/* Reusable date-range control. The host supplies calendar rules and change handling. */
(function (root) {
  'use strict';
  class JcapDateRangePicker {
    constructor(container, {prefix, resolveRange, onChange, initial, maxDate}) {
      if (!/^[a-z][a-z0-9-]*$/.test(prefix)) throw new Error('Use a unique lowercase date-picker prefix.');
      this.resolveRange = resolveRange;
      this.onChange = onChange;
      container.classList.add('jcap-date-range');
      container.innerHTML = `<div class="jcap-range-heading">Chart period</div><div class="jcap-range-presets" role="group" aria-label="Chart date range"></div>
        <div class="jcap-range-dates"><label>From<input id="${prefix}-from" type="date" aria-label="Chart start date"></label><span aria-hidden="true">–</span><label>To<input id="${prefix}-to" type="date" aria-label="Chart end date"></label><button id="${prefix}-clear-dates" type="button" class="jcap-range-button">Reset to 5Y</button></div><p class="jcap-range-error" role="status" aria-live="polite"></p>`;
      this.from = container.querySelector(`#${prefix}-from`);
      this.to = container.querySelector(`#${prefix}-to`);
      this.from.max = this.to.max = maxDate;
      this.error = container.querySelector('.jcap-range-error');
      this.buttons = [];
      for (const [key,label] of [['ytd','YTD'],['1m','1M'],['3m','3M'],['6m','6M'],['1y','1Y'],['2y','2Y'],['3y','3Y'],['5y','5Y']]) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'jcap-range-button'; button.textContent = label;
        button.setAttribute(`data-${prefix}-range`, key);
        button.onclick = () => this.set({preset:key,...resolveRange(key)}, true);
        container.querySelector('.jcap-range-presets').append(button);
        this.buttons.push([key,button]);
      }
      container.querySelector(`#${prefix}-clear-dates`).onclick = () => this.set({preset:'5y',...resolveRange('5y')}, true);
      const custom = () => this.set({preset:'custom',from:this.from.value,to:this.to.value}, true);
      this.from.onchange = this.to.onchange = custom;
      this.set(initial);
    }
    set(value, notify = false) {
      this.from.value = value.from; this.to.value = value.to;
      const valid = this.from.validity.valid && this.to.validity.valid && this.from.value && this.to.value && this.from.value <= this.to.value;
      this.error.textContent = valid ? '' : 'Choose a start date and an end date, up to today.';
      this.from.setAttribute('aria-invalid', String(!valid)); this.to.setAttribute('aria-invalid', String(!valid));
      for (const [key,button] of this.buttons) {
        const active = key === value.preset && !!valid;
        button.classList.toggle('active',active); button.setAttribute('aria-pressed',String(active));
      }
      if (valid && notify) this.onChange(value);
    }
  }
  root.JcapDateRangePicker = JcapDateRangePicker;
})(typeof window === 'undefined' ? globalThis : window);
