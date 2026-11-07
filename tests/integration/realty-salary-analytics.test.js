import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, getByRole } from '@testing-library/dom';
import { Http } from 'js/http';
import { Storage } from 'js/storage';
import { RealtySalaryAnalytics } from 'js/features/realtySalaryAnalytics';
import { loadPage } from '../helpers/loadPage';

afterEach(() => vi.useRealTimers());

test('checks only other owners’ production, spaces requests, and groups by the property page bonus', async () => {
  vi.useFakeTimers();
  loadPage('syndicate-production');
  const syndicate = document.cloneNode(true);
  const links = [...syndicate.querySelectorAll('a[href^="/object.php?id="]')];
  expect(links).toHaveLength(111);
  const checkedIds = ['21453', '186081', '178033', '178031'];
  const savedProperties = links.slice(4).map((link) => [Number(link.href.split('=')[1]), link.href, '']);
  syndicate.body.insertAdjacentHTML('afterbegin', '<a href="/object.php?id=999">Unrelated property</a>');
  links[3].closest('tr').after(links[0].closest('tr').cloneNode(true));

  loadPage('property-salary');
  Storage.setProductionProperties(savedProperties);
  const property = document.cloneNode(true);
  const higherBonus = property.cloneNode(true);
  higherBonus.querySelector('.bodygreenbg b').textContent = '$1,050';
  higherBonus.querySelector('center').innerHTML = '<b>Фабрика инженерных поясов</b> (6)';
  const sameBonus = property.cloneNode(true);
  sameBonus.querySelector('center').innerHTML = '<b>Плантация</b> (9)';
  const pages = [syndicate, property, higherBonus, sameBonus];
  const fetchGet = vi.spyOn(Http, 'fetchGet').mockImplementation(async () => {
    if (!pages.length) throw new Error('Property unavailable');
    return pages.shift();
  });

  RealtySalaryAnalytics.init(document.body);
  const details = document.querySelector('details');
  details.open = true;
  const input = getByRole(details, 'textbox', { name: 'Syndicate number' });
  expect(input.value).toBe('6001');
  input.value = '42';
  const button = getByRole(details, 'button', { name: 'Calculate salaries' });
  fireEvent.click(button);
  expect(button.disabled).toBe(true);
  expect(fetchGet.mock.calls).toEqual([['/syndicate.php?id=42&page=own']]);
  await vi.advanceTimersByTimeAsync(199);
  expect(fetchGet).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetchGet).toHaveBeenLastCalledWith('/object.php?id=21453');
  await vi.advanceTimersByTimeAsync(199);
  expect(fetchGet).toHaveBeenCalledTimes(2);
  await vi.runAllTimersAsync();

  expect(fetchGet.mock.calls.slice(1)).toEqual(checkedIds.map((id) => [`/object.php?id=${id}`]));
  expect([...details.querySelectorAll('tbody tr')].map((row) => [...row.cells].map((cell) => cell.textContent)))
    .toEqual([['$1,050', '1', '6'], ['$214', '2', '22']]);
  expect(getByRole(details, 'status').textContent).toBe('Checked 4 properties for #42. Bonus unavailable for 1.');
  expect(button.disabled).toBe(false);
});
