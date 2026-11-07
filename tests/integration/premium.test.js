import { beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, getByRole } from '@testing-library/dom';

vi.mock('js/settings', () => ({
  Settings: { resources: { steel: 20, hours: 400 } },
}));
vi.mock('js/propertyInfo', () => ({ PropertyInfo: {} }));

import { ObjectEdit } from 'js/initialization/objectEdit';
import { Settings } from 'js/settings';
import { Storage } from 'js/storage';

beforeEach(() => {
  localStorage.removeItem('production-properties');
  Settings.sectorSalaries = {};
  Settings.sectorSalaryEnabled = {};
  // Production-table structure from the supplied objectedit.php capture.
  document.body.innerHTML = `<form action="/objectedit.php"><table>
    <tr><td>Ресурс</td><td>Наличие</td><td>Цена за единицу</td></tr>
    <tr><td>Сталь</td><td>10</td><td><input name="pricer[metal]" value="15"></td></tr>
    <tr>
      <td bgcolor="#d0eed0" colspan="3" align="right"><font color="#990000"><b>Премия за работу, $/час:</b></font></td>
      <td bgcolor="#d0eed0"><input type="text" name="premium" value="383" style="width:100%;min-width:33px;"></td>
      <td bgcolor="#d0eed0"><i>(минимум $200)</i></td>
    </tr>
  </table></form>`;
});

test('premium changes only when its saved value is clicked, then shows a check', () => {
  const input = document.querySelector('[name="premium"]');
  ObjectEdit.markPrices();
  expect(input.value).toBe('383');
  expect(input.closest('tr').querySelector('.saved-price').textContent).toBe('400');
  fireEvent.click(input.closest('tr').querySelector('.saved-price'));
  expect(input.value).toBe('400');
  expect(input.closest('tr').querySelector('.saved-price--ok').textContent).toBe('✓');
  expect(document.querySelector('[name="pricer[metal]"]').value).toBe('15');
});

test('apply all fills both resources and premium without submitting', () => {
  const submit = vi.fn((event) => event.preventDefault());
  document.querySelector('form').addEventListener('submit', submit);
  ObjectEdit.markPrices();
  fireEvent.click(getByRole(document.body, 'button', { name: 'apply all' }));
  expect(document.querySelector('[name="premium"]').value).toBe('400');
  expect(document.querySelector('[name="pricer[metal]"]').value).toBe('20');
  expect(document.querySelectorAll('.saved-price--ok')).toHaveLength(2);
  expect(submit).not.toHaveBeenCalled();
});

test.each([
  [true, 480],
  [false, 400],
])('saved salary and apply all respect a sector checkbox set to %s', (enabled, salary) => {
  document.querySelector('form').insertAdjacentHTML('afterbegin', '<input type="hidden" name="id" value="123">');
  Storage.setProductionProperties([['123', 'https://www.gwars.io/object.php?id=123', 'North']]);
  Settings.sectorSalaries = { North: 480 };
  Settings.sectorSalaryEnabled = { North: enabled };

  const input = document.querySelector('[name="premium"]');
  ObjectEdit.markPrices();
  expect(input.closest('tr').querySelector('.saved-price').textContent).toBe(String(salary));
  fireEvent.click(getByRole(document.body, 'button', { name: 'apply all' }));
  expect(input.value).toBe(String(salary));
});

test('pages without a premium input still decorate resource prices', () => {
  document.querySelector('[name="premium"]').closest('tr').remove();
  ObjectEdit.markPrices();
  expect(document.querySelectorAll('.saved-price')).toHaveLength(1);
});

test('matching premium shows a check immediately', () => {
  document.querySelector('[name="premium"]').value = '400';
  ObjectEdit.markPrices();
  expect(document.querySelector('[name="premium"]').closest('tr').querySelector('.saved-price--ok')).not.toBeNull();
});
