/* github_contributions.js
   Renders the GitHub contribution calendar on github.html from window.GITHUB_CONTRIBUTIONS
   (Javascript/github_contributions_data.js, refreshed weekly by
   .github/workflows/github-contributions.yml). Script data rather than fetched JSON, so it
   also works when the page is opened from disk. ES5 only.

   Data: { login, years: [{ key, label, total, weeks: [[[date, count, level 0-4], ...], ...] }] }
   with years[0] the rolling last year, then calendar years newest first. The older single-year
   form { login, total, weeks } is still accepted.
*/
(function () {
    'use strict';

    // OFF SWITCH: set to false to hide the whole Contributions section on github.html.
    // (To stop the weekly data update, see CONTRIBUTIONS_ENABLED in
    // .github/workflows/github-contributions.yml.)
    var SHOW_CONTRIBUTIONS = true;

    var MIN_COL_PX = 10;     // below this per week the chart scrolls sideways instead of shrinking
    var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    var root = document.getElementById('gh-contrib');
    if (!root) return;

    if (!SHOW_CONTRIBUTIONS) {
        var section = root.closest ? root.closest('.gh-contrib-section') : null;
        (section || root).style.display = 'none';
        return;
    }

    var data = window.GITHUB_CONTRIBUTIONS;
    var profileUrl = 'https://github.com/' + ((data && data.login) || 'axlemike');

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    }
    function fmt(n) { return n.toLocaleString ? n.toLocaleString() : String(n); }

    // Normalise both data formats to a list of years
    var years = [];
    if (data && data.years && data.years.length) years = data.years;
    else if (data && data.weeks && data.weeks.length) years = [{ key: 'last', label: 'Last year', total: data.total, weeks: data.weeks }];
    // Drop calendar years with no contributions so they aren't offered as choices
    // (the rolling "Last year" view is always kept).
    years = years.filter(function (y) {
        return y && y.weeks && y.weeks.length && (y.key === 'last' || y.total > 0);
    });

    if (!years.length) {
        root.innerHTML = '';
        var p = el('p', 'gh-contrib-empty');
        p.appendChild(document.createTextNode('The contribution chart isn’t available right now. See it on '));
        var a = el('a', null, 'GitHub');
        a.href = profileUrl; a.target = '_blank'; a.rel = 'noopener';
        p.appendChild(a);
        p.appendChild(document.createTextNode('.'));
        root.appendChild(p);
        return;
    }

    // All-time total = sum of the calendar years (the rolling year overlaps them)
    var calendarYears = years.filter(function (y) { return y.key !== 'last'; });
    var allTime = 0;
    calendarYears.forEach(function (y) { allTime += y.total; });
    var firstYear = calendarYears.length ? calendarYears[calendarYears.length - 1].label : null;

    // "2026-03-04" -> Date at UTC midnight (avoids local-timezone day shifts)
    function parseDay(s) {
        var p = s.split('-');
        return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    }
    function cellLabel(day) {
        var d = parseDay(day[0]);
        var n = day[1];
        return (n === 0 ? 'No' : fmt(n)) + ' contribution' + (n === 1 ? '' : 's') + ' on ' +
            MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
    }

    // ------------------------------------------------------------------ layout
    root.innerHTML = '';

    var picker = null;
    if (years.length > 1) {
        picker = el('div', 'gh-contrib-years');
        picker.setAttribute('role', 'group');
        picker.setAttribute('aria-label', 'Choose a year');
        root.appendChild(picker);
    }

    var summary = el('p', 'gh-contrib-summary');
    summary.setAttribute('aria-live', 'polite');
    root.appendChild(summary);

    var scroller = el('div', 'gh-contrib-scroll');
    root.appendChild(scroller);

    var legend = el('div', 'gh-contrib-legend');
    legend.setAttribute('aria-hidden', 'true');
    legend.appendChild(el('span', null, 'Less'));
    for (var l = 0; l < 5; l++) legend.appendChild(el('span', 'gh-contrib-cell gh-l' + l));
    legend.appendChild(el('span', null, 'More'));
    root.appendChild(legend);

    // ------------------------------------------------------------------ one year's chart
    function renderYear(year) {
        summary.innerHTML = '';
        summary.appendChild(el('strong', null, fmt(year.total)));
        summary.appendChild(document.createTextNode(' contribution' + (year.total === 1 ? '' : 's') +
            (year.key === 'last' ? ' in the last year' : ' in ' + year.label)));
        if (calendarYears.length > 1 && firstYear) {
            summary.appendChild(el('span', 'gh-contrib-alltime', ' · ' + fmt(allTime) + ' since ' + firstYear));
        }

        var weeks = year.weeks;
        var n = weeks.length;
        var cols = 'repeat(' + n + ', minmax(0, 1fr))';

        var chart = el('div', 'gh-contrib-chart');
        chart.setAttribute('role', 'img');
        chart.setAttribute('aria-label', year.total + ' GitHub contributions ' +
            (year.key === 'last' ? 'in the last year' : 'in ' + year.label));
        chart.style.minWidth = (n * MIN_COL_PX + 30) + 'px';

        // Month labels: one at the first week of each month, dropping a label that would
        // collide with the next one (a partial month squeezed into 1-2 columns)
        var marks = [];
        var lastMonth = -1;
        weeks.forEach(function (week, wi) {
            var m = parseDay(week[0][0]).getUTCMonth();
            if (m !== lastMonth) { marks.push({ col: wi, month: m }); lastMonth = m; }
        });
        var months = el('div', 'gh-contrib-months');
        months.style.gridTemplateColumns = cols;
        marks.forEach(function (mk, i) {
            var next = marks[i + 1];
            if (next && next.col - mk.col < 3) return;
            var s = el('span', null, MONTHS[mk.month]);
            s.style.gridColumn = String(mk.col + 1);
            s.style.gridRow = '1';
            months.appendChild(s);
        });

        // Weekday labels (Mon / Wed / Fri, like GitHub)
        var days = el('div', 'gh-contrib-days');
        days.setAttribute('aria-hidden', 'true');
        ['', 'Mon', '', 'Wed', '', 'Fri', ''].forEach(function (t) { days.appendChild(el('span', null, t)); });

        // Squares, each placed explicitly by week column and weekday row
        var grid = el('div', 'gh-contrib-grid');
        grid.style.gridTemplateColumns = cols;
        weeks.forEach(function (week, wi) {
            week.forEach(function (day) {
                var c = el('span', 'gh-contrib-cell gh-l' + day[2]);
                c.title = cellLabel(day);
                c.style.gridColumn = String(wi + 1);
                c.style.gridRow = String(parseDay(day[0]).getUTCDay() + 1);
                grid.appendChild(c);
            });
        });

        chart.appendChild(months);
        chart.appendChild(days);
        chart.appendChild(grid);
        scroller.innerHTML = '';
        scroller.appendChild(chart);

        // On narrow screens start at the most recent weeks
        scroller.scrollLeft = scroller.scrollWidth;
    }

    // ------------------------------------------------------------------ year picker
    var buttons = [];
    function select(index) {
        buttons.forEach(function (b, i) { b.setAttribute('aria-pressed', i === index ? 'true' : 'false'); });
        renderYear(years[index]);
    }
    if (picker) {
        years.forEach(function (y, i) {
            var b = el('button', 'gh-contrib-year', y.label);
            b.type = 'button';
            b.addEventListener('click', function () { select(i); });
            picker.appendChild(b);
            buttons.push(b);
        });
    }
    select(0);
})();
