/* Reusable date-range control. The host supplies calendar rules and change handling. */
(function (root) {
  'use strict';
  const DAY_MS = 86400000;
  const dayNumber = date => Date.parse(date+'T00:00:00Z') / DAY_MS;
  const isoDay = day => new Date(day*DAY_MS).toISOString().slice(0,10);

  class JcapDateRangePicker {
    constructor(container, {prefix, resolveRange, onChange, initial, maxDate, minDate = initial.from}) {
      if (!/^[a-z][a-z0-9-]*$/.test(prefix)) throw new Error('Use a unique lowercase date-picker prefix.');
      this.resolveRange = resolveRange;
      this.onChange = onChange;
      container.classList.add('jcap-control-card', 'jcap-date-range');
      container.innerHTML = `<h2 class="jcap-control-heading">Date Range</h2>
        <div class="jcap-range-content">
          <div class="jcap-range-dates"><label>From<input id="${prefix}-from" type="date" aria-label="Chart start date"></label><label>To<input id="${prefix}-to" type="date" aria-label="Chart end date"></label></div>
          <div class="jcap-range-timeline" role="group" aria-label="Chart timeline">
            <div class="jcap-range-track">
              <span class="jcap-range-fill" aria-hidden="true"></span>
              <input type="range" class="jcap-range-start" aria-label="Timeline start date">
              <input type="range" class="jcap-range-end" aria-label="Timeline end date">
            </div>
            <div class="jcap-range-years" aria-hidden="true"><span></span><span></span><span></span></div>
          </div>
          <div class="jcap-range-presets" role="group" aria-label="Chart date range">
            <details class="jcap-range-more"><summary class="jcap-range-button">More</summary><div class="jcap-range-shortcuts"></div></details>
          </div>
          <p class="jcap-range-error" role="status" aria-live="polite"></p>
        </div>`;
      this.from = container.querySelector(`#${prefix}-from`);
      this.to = container.querySelector(`#${prefix}-to`);
      this.from.max = this.to.max = maxDate;
      this.error = container.querySelector('.jcap-range-error');
      this.buttons = [];
      this.track = container.querySelector('.jcap-range-track');
      this.start = container.querySelector('.jcap-range-start');
      this.end = container.querySelector('.jcap-range-end');
      this.years = container.querySelectorAll('.jcap-range-years span');
      this.minDay = dayNumber(minDate);
      this.maxDay = dayNumber(maxDate);
      const presets = container.querySelector('.jcap-range-presets');
      const more = presets.querySelector('details');
      const shortcuts = more.querySelector('.jcap-range-shortcuts');
      for (const [key,label] of [['1y','1Y'],['2y','2Y'],['3y','3Y'],['5y','5Y'],['10y','10Y'],['ytd','YTD'],['1m','1M'],['3m','3M'],['6m','6M']]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'jcap-range-button';
        button.textContent = label;
        button.setAttribute(`data-${prefix}-range`,key);
        button.onclick = () => {
          this.set({preset:key,...resolveRange(key)},true);
          if (shortcuts.contains(button)) {
            more.open = false;
            more.querySelector('summary').focus();
          }
        };
        if (key.endsWith('y')) presets.insertBefore(button,more);
        else shortcuts.append(button);
        this.buttons.push([key,button]);
      }
      const reset = document.createElement('button');
      reset.id = `${prefix}-clear-dates`;
      reset.type = 'button';
      reset.className = 'jcap-range-button';
      reset.textContent = 'Reset to 5Y';
      reset.onclick = () => {
        this.set({preset:'5y',...resolveRange('5y')},true);
        more.open = false;
        more.querySelector('summary').focus();
      };
      shortcuts.append(reset);
      const custom = () => this.set({preset:'custom',from:this.from.value,to:this.to.value}, true);
      this.from.onchange = this.to.onchange = custom;
      this.start.oninput = () => {
        this.start.value = Math.min(Number(this.start.value),Number(this.end.value));
        this.previewTimeline();
      };
      this.end.oninput = () => {
        this.end.value = Math.max(Number(this.end.value),Number(this.start.value));
        this.previewTimeline();
      };
      this.start.onchange = this.end.onchange = custom;
      this.set(initial);
    }
    previewTimeline() {
      this.from.value = isoDay(Number(this.start.value));
      this.to.value = isoDay(Number(this.end.value));
      this.updateTrack();
    }
    updateTrack() {
      const min = Number(this.start.min);
      const span = Math.max(1,this.maxDay-min);
      const percent = input => 100*(Number(input.value)-min)/span+'%';
      this.track.style.setProperty('--range-from',percent(this.start));
      this.track.style.setProperty('--range-to',percent(this.end));
      this.start.setAttribute('aria-valuetext',this.from.value);
      this.end.setAttribute('aria-valuetext',this.to.value);
      this.track.classList.toggle('jcap-range-at-end',Number(this.start.value)===this.maxDay);
    }
    syncTimeline() {
      const min = Math.min(this.minDay,dayNumber(this.from.value));
      this.start.min = this.end.min = min;
      this.start.max = this.end.max = this.maxDay;
      this.start.value = dayNumber(this.from.value);
      this.end.value = dayNumber(this.to.value);
      [min,Math.round((min+this.maxDay)/2),this.maxDay].forEach((day,index)=>{
        this.years[index].textContent = isoDay(day).slice(0,4);
      });
      this.updateTrack();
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
      if (valid) this.syncTimeline();
      if (valid && notify) this.onChange(value);
    }
  }
  root.JcapDateRangePicker = JcapDateRangePicker;
})(typeof window === 'undefined' ? globalThis : window);
