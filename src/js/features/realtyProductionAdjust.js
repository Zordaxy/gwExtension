export const RealtyProductionAdjust = {
  init() {
    if (location.pathname !== '/info.realty.php' || document.querySelector('[data-test-adjust-production]')) return;
    const continuous = document.querySelector('[data-test-continuously-bump]');
    if (!continuous) return;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'realty-adjust-resources';
    button.textContent = 'adjust resources';
    button.setAttribute('data-test-adjust-production', '');
    button.title = 'Apply the checked resource prices, salary, and production level saved in the extension settings';
    const done = document.createElement('span');
    done.className = 'green';
    done.textContent = '✓';
    done.title = 'Production adjustment finished';
    done.setAttribute('data-test-production-adjust-done', '');
    done.hidden = true;
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.setAttribute('data-test-production-adjust-status', '');
    const skipped = document.createElement('span');
    skipped.setAttribute('data-test-production-adjust-skipped', '');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'realty-adjust-resources';
    retry.setAttribute('data-test-retry-production-adjust', '');
    retry.title = 'Retry only failed properties using the current saved resource, salary, and production level settings';
    retry.hidden = true;
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.className = 'realty-adjust-resources production-adjust-stop';
    stop.textContent = 'stop';
    stop.title = 'Stop opening and saving more properties. A save already submitted may still complete.';
    stop.setAttribute('data-test-stop-production-adjust', '');
    stop.hidden = true;
    const failures = document.createElement('div');
    failures.className = 'production-adjust-failures';
    failures.setAttribute('data-test-production-adjust-failures', '');
    failures.hidden = true;
    continuous.after(' ', button, ' ', stop, ' ', done, ' ', status, ' ', skipped, ' ', retry, failures);

    let timer;
    let starting = false;
    let stopping = false;
    let disposed = false;
    let observingRun = false;
    let lastResult = {};
    const show = (result) => {
      if (result?.error && result.total == null) result = { ...lastResult, ...result, running: false };
      lastResult = result;
      const failed = result?.failedProperties || [];
      button.disabled = starting || !!result?.running;
      stop.hidden = !result?.running;
      stop.disabled = stopping || !result?.running;
      retry.disabled = button.disabled;
      retry.hidden = !!result?.running || !failed.length;
      retry.textContent = `retry failed (${failed.length})`;
      done.hidden = !(!result?.running && !result?.stopped && !result?.error && result?.ok !== false &&
        !failed.length && result?.total > 0 && result.completed + (result.skipped || 0) === result.total);
      status.textContent = result?.error || (result?.total != null
        ? `${result.running ? 'Adjusting' : result.stopped ? 'Stopped' : 'Finished'}: ${result.completed}/${result.total} properties saved${result.skipped ? `, ${result.skipped} skipped` : ''}${failed.length ? `, ${failed.length} failed` : ''}${result.unverifiedProperty ? `. Property #${result.unverifiedProperty} was submitted but not verified; check it before running again.` : ''}` : '');
      status.classList.toggle('red', failed.length > 0 || !!result?.error);
      failures.replaceChildren();
      failures.hidden = !failed.length;
      if (failed.length) {
        const heading = document.createElement('strong');
        heading.textContent = 'Failed properties';
        const table = document.createElement('table');
        const header = table.createTHead().insertRow();
        ['Property', 'Stage', 'What failed'].forEach((text) => {
          const cell = document.createElement('th');
          cell.textContent = text;
          header.append(cell);
        });
        const stages = { loading: 'Opening page', preparing: 'Checking form', saving: 'Submitting settings',
          reloading: 'Reloading saved page', 'awaiting-verification': 'Loading saved values', verifying: 'Verifying saved values' };
        const body = table.createTBody();
        for (const property of failed) {
          const row = body.insertRow();
          const link = document.createElement('a');
          link.href = `/object.php?id=${encodeURIComponent(property.id)}`;
          const name = property.name?.match(/^Управление объектом\s*#\d+\s*\((.*)\)\s*\|/)?.[1] || property.name;
          link.textContent = name ? `${name} (#${property.id})` : `#${property.id}`;
          link.target = '_blank';
          link.rel = 'noopener';
          row.insertCell().append(link);
          row.insertCell().textContent = stages[property.phase] || property.phase || 'Updating property';
          const reason = row.insertCell();
          reason.textContent = property.reason;
          for (const detail of property.details || []) {
            const line = document.createElement('div');
            line.textContent = `${detail.field}: requested ${detail.expected ?? 'unknown'}, returned ${detail.actual == null || detail.actual === '' ? 'missing' : detail.actual}`;
            reason.append(line);
          }
        }
        failures.append(heading, table);
      }
      skipped.replaceChildren();
      for (const property of result?.skippedProperties || []) {
        const link = document.createElement('a');
        link.href = `/objectedit.php?id=${encodeURIComponent(property.id)}`;
        link.textContent = `#${property.id}`;
        link.title = `${property.name || ''}: ${property.reason}`;
        link.target = '_blank';
        link.rel = 'noopener';
        skipped.append(link, ` (${property.reason}) `);
      }
      clearTimeout(timer);
      if (result?.running && !disposed) timer = setTimeout(refresh, 1000);
    };
    const refresh = async () => {
      try {
        const result = await chrome.runtime.sendMessage({ type: 'production-adjust-status' });
        if (result?.running) observingRun = true;
        // Restore an active batch after reload, but keep old completed results
        // out of a newly loaded page. Polls for a run observed here may finish it.
        if (!starting && !stopping && !disposed) show(observingRun ? result : {});
      } catch (error) { if (!starting && !stopping && !disposed) show({ error: error.message }); }
    };
    const run = async (retryOnly = false) => {
      if (button.disabled || (retryOnly && retry.disabled)) return;
      starting = true;
      observingRun = true;
      button.disabled = true;
      retry.disabled = true;
      retry.hidden = true;
      done.hidden = true;
      status.textContent = '';
      skipped.replaceChildren();
      failures.replaceChildren();
      failures.hidden = true;
      clearTimeout(timer);
      try {
        const result = await chrome.runtime.sendMessage({ type: retryOnly ? 'retry-production-adjust' : 'start-production-adjust' });
        starting = false;
        show(result);
      } catch (error) {
        starting = false;
        show({ error: error.message });
      }
    };
    button.onclick = () => run();
    retry.onclick = () => run(true);
    stop.onclick = async () => {
      if (stop.disabled) return;
      stopping = true;
      stop.disabled = true;
      status.textContent = 'Stopping…';
      clearTimeout(timer);
      try {
        const result = await chrome.runtime.sendMessage({ type: 'stop-production-adjust' });
        stopping = false;
        show(result);
      } catch (error) {
        stopping = false;
        show({ ...lastResult, error: error.message });
      }
    };
    window.addEventListener('pagehide', () => { disposed = true; clearTimeout(timer); }, { once: true });
    refresh();
  },
};
