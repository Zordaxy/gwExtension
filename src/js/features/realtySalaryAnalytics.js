import { Http } from 'js/http';
import { Storage } from 'js/storage';

function productionIds(doc) {
  const heading = [...doc.querySelectorAll('td[colspan]')].find((cell) =>
    /^Собственное производство(?:\s*\(\d+\))?$/.test(cell.textContent.trim()));
  if (!heading) throw new Error('Could not find Собственное производство on the syndicate page.');

  const row = heading.parentElement;
  const ids = new Set();
  for (const property of [...row.closest('table').rows].slice(row.rowIndex + 1)) {
    if (property.cells.length === 1 && property.cells[0].colSpan > 1) break;
    const href = property.cells[0]?.querySelector('a[href*="object.php?id="]')?.getAttribute('href');
    const id = href?.match(/^(?:https?:\/\/(?:www\.)?gwars\.io)?\/?object\.php\?id=(\d+)(?:[&#]|$)/)?.[1];
    if (id) ids.add(id);
  }
  return [...ids];
}

function propertySalary(doc) {
  const text = doc.body.textContent;
  const bonus = text.match(/Премия\s+за\s+работу:\s*\$\s*(\d+(?:[,\s]\d{3})*)/);
  if (!bonus) throw new Error('Work bonus is unavailable.');

  let spaces;
  for (const name of doc.querySelectorAll('.greenbg center > b:first-child')) {
    const suffix = name.parentElement.textContent.trimStart().slice(name.textContent.trim().length);
    const capacity = suffix.match(/^\s*\((\d+)\)/);
    if (capacity) {
      spaces = Number(capacity[1]);
      break;
    }
  }
  const area = text.match(/Площадь:\s*(\d+)/);
  return { salary: Number(bonus[1].replace(/[,\s]/g, '')), spaces: spaces ?? (area ? Number(area[1]) : null) };
}

export const RealtySalaryAnalytics = {
  init(container) {
    const details = document.createElement('details');
    details.className = 'realty-sellers-details realty-salary-analytics';
    details.innerHTML = `
      <summary>Analytics</summary>
      <form>
        <label>Syndicate number <input name="syndicate" value="6001" inputmode="numeric" pattern="0*[1-9][0-9]*" size="8" required></label>
        <button type="submit" class="apply-all">Calculate salaries</button>
      </form>
      <div role="status"></div>
      <table class="realty-seller-summary" hidden>
        <thead><tr><th>Work bonus</th><th>Properties</th><th>Total spaces</th></tr></thead>
        <tbody></tbody>
      </table>`;
    container.append(details);

    const form = details.querySelector('form');
    const input = form.elements.syndicate;
    const button = form.querySelector('button');
    const status = details.querySelector('[role="status"]');
    const table = details.querySelector('table');
    const body = table.tBodies[0];
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (button.disabled || !form.checkValidity()) return;
      const syndicate = input.value;
      input.disabled = button.disabled = true;
      table.hidden = true;
      body.replaceChildren();
      status.textContent = `Loading syndicate #${syndicate}…`;

      try {
        const savedIds = new Set((Storage.getProductionProperties() || []).map(([id]) => String(id)));
        const doc = await Http.fetchGet(`/syndicate.php?id=${syndicate}&page=own`);
        const ids = productionIds(doc).filter((id) => !savedIds.has(id));
        const groups = new Map();
        let unavailable = 0;
        let checked = 0;
        for (const id of ids) {
          status.textContent = `Checking properties ${checked}/${ids.length}…`;
          await new Promise((resolve) => setTimeout(resolve, 200));
          try {
            const { salary, spaces } = propertySalary(await Http.fetchGet(`/object.php?id=${id}`));
            const group = groups.get(salary) ?? { properties: 0, spaces: 0, unknownSpaces: 0 };
            group.properties++;
            group.spaces += spaces ?? 0;
            if (spaces === null) group.unknownSpaces++;
            groups.set(salary, group);
          } catch {
            unavailable++;
          }
          checked++;
        }

        for (const [salary, group] of [...groups].sort(([a], [b]) => b - a)) {
          const row = body.insertRow();
          row.insertCell().textContent = `$${salary.toLocaleString('en-US')}`;
          row.insertCell().textContent = group.properties;
          row.insertCell().textContent = group.unknownSpaces
            ? `${group.spaces} known · ${group.unknownSpaces} properties missing space data`
            : group.spaces;
        }
        table.hidden = !groups.size;
        status.textContent = ids.length
          ? `Checked ${checked} properties for #${syndicate}.${unavailable ? ` Bonus unavailable for ${unavailable}.` : ''}`
          : `No properties to check for #${syndicate}.`;
      } catch (error) {
        status.textContent = `Salary calculation failed. ${error.message}`;
      } finally {
        input.disabled = button.disabled = false;
      }
    };
  },
};
