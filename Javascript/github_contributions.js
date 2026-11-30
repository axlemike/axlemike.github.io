/* github_contributions.js
   Renders the GitHub contribution calendar on github.html from window.GITHUB_CONTRIBUTIONS
   (Javascript/github_contributions_data.js, refreshed daily by
   .github/workflows/github-contributions.yml). Script data rather than fetched JSON, so it
   also works when the page is opened from disk. ES5 only.
*/
(function () {
    'use strict';

    // OFF SWITCH: set to false to hide the whole Contributions section on github.html.
    // (To stop the weekly data update, see CONTRIBUTIONS_ENABLED in
    // .github/workflows/github-contributions.yml.)
    var SHOW_CONTRIBUTIONS = true;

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

    if (!data || !data.weeks || !data.weeks.length) {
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

    var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    // "2026-03-04" -> Date at UTC midnight (avoids local-timezone day shifts)
    function parseDay(s) {
        var p = s.split('-');
        return new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    }
    function label(day) {
        var d = parseDay(day[0]);
        var n = day[1];
        return (n === 0 ? 'No' : n) + ' contribution' + (n === 1 ? '' : 's') + ' on ' +
            MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear();
    }

    root.innerHTML = '';

    var summary = el('p', 'gh-contrib-summary');
    summary.appendChild(el('strong', null, data.total.toLocaleString ? data.total.toLocaleString() : String(data.total)));
    summary.appendChild(document.createTextNode(' contributions in the last year'));
    root.appendChild(summary);

    // Scrolls sideways on narrow screens instead of squashing the cells
    var scroller = el('div', 'gh-contrib-scroll');
    var chart = el('div', 'gh-contrib-chart');
    chart.setAttribute('role', 'img');
    chart.setAttribute('aria-label', data.total + ' GitHub contributions in the last year');

    // Weekday labels (Mon / Wed / Fri, like GitHub)
    var days = el('div', 'gh-contrib-days');
    ['', 'Mon', '', 'Wed', '', 'Fri', ''].forEach(function (t) { days.appendChild(el('span', null, t)); });

    var body = el('div', 'gh-contrib-body');
    var months = el('div', 'gh-contrib-months');
    var grid = el('div', 'gh-contrib-grid');

    var lastMonth = -1;
    data.weeks.forEach(function (week, wi) {
        // Month label above the first week that starts in a new month
        var m = parseDay(week[0][0]).getUTCMonth();
        var mLabel = el('span', null, '');
        if (m !== lastMonth) {
            // skip a label squeezed into the last 2 columns before the next one
            if (wi < data.weeks.length - 2 || lastMonth === -1) mLabel.textContent = MONTHS[m];
            lastMonth = m;
        }
        months.appendChild(mLabel);

        var col = el('div', 'gh-contrib-week');
        // A partial first week starts later than Sunday: pad it so days line up by weekday
        if (wi === 0) {
            var pad = parseDay(week[0][0]).getUTCDay();
            for (var i = 0; i < pad; i++) col.appendChild(el('span', 'gh-contrib-cell gh-contrib-pad'));
        }
        week.forEach(function (day) {
            var c = el('span', 'gh-contrib-cell gh-l' + day[2]);
            c.title = label(day);
            col.appendChild(c);
        });
        grid.appendChild(col);
    });

    body.appendChild(months);
    body.appendChild(grid);
    chart.appendChild(days);
    chart.appendChild(body);
    scroller.appendChild(chart);
    root.appendChild(scroller);

    // Legend
    var legend = el('div', 'gh-contrib-legend');
    legend.appendChild(el('span', null, 'Less'));
    for (var l = 0; l < 5; l++) legend.appendChild(el('span', 'gh-contrib-cell gh-l' + l));
    legend.appendChild(el('span', null, 'More'));
    root.appendChild(legend);

    // Start scrolled to the most recent weeks on narrow screens
    scroller.scrollLeft = scroller.scrollWidth;
})();
