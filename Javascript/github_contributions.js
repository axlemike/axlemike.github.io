/* github_contributions.js
   Renders the GitHub contribution calendar on github.html from window.GITHUB_CONTRIBUTIONS
   (Javascript/github_contributions_data.js, refreshed weekly by
   .github/workflows/github-contributions.yml). It is script data rather than fetched JSON so
   the page also works when opened from disk. ES5 only.

   Data: { login, years: [{ key, label, total, weeks: [[[date, count, level 0-4], ...], ...] }] }
   with years[0] the rolling last year, then calendar years newest first.
*/
(function () {
    'use strict';

    // Off switch: set to false to hide the whole Contributions section on github.html.
    // To stop the weekly data update, see CONTRIBUTIONS_ENABLED in the workflow.
    var SHOW_CONTRIBUTIONS = true;

    var MIN_COLUMN_PIXELS = 10;   // below this per week the chart scrolls sideways instead of shrinking
    var MIN_MONTH_LABEL_COLUMNS = 3;
    var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var ROLLING_YEAR_KEY = 'last';

    var root = document.getElementById('gh-contrib');
    if (!root) {
        return;
    }

    if (!SHOW_CONTRIBUTIONS) {
        var section = root.closest('.gh-contrib-section');
        (section || root).style.display = 'none';
        return;
    }

    var data = window.GITHUB_CONTRIBUTIONS;
    var profileUrl = 'https://github.com/' + ((data && data.login) || 'axlemike');

    function createElement(tagName, className, text) {
        var element = document.createElement(tagName);
        if (className) {
            element.className = className;
        }
        if (text != null) {
            element.textContent = text;
        }
        return element;
    }

    function formatNumber(value) {
        return value.toLocaleString();
    }

    function pluralSuffix(count) {
        return (count === 1) ? '' : 's';
    }

    function periodText(year) {
        return (year.key === ROLLING_YEAR_KEY) ? 'in the last year' : ('in ' + year.label);
    }

    // Calendar years with no contributions aren't offered as choices; the rolling year always is.
    var years = ((data && data.years) || []).filter(function (year) {
        return year && year.weeks && (year.weeks.length > 0) && ((year.key === ROLLING_YEAR_KEY) || (year.total > 0));
    });

    if (years.length === 0) {
        var emptyMessage = createElement('p', 'gh-contrib-empty');
        emptyMessage.appendChild(document.createTextNode('The contribution chart isn’t available right now. See it on '));
        var profileLink = createElement('a', null, 'GitHub');
        profileLink.href = profileUrl;
        profileLink.target = '_blank';
        profileLink.rel = 'noopener';
        emptyMessage.appendChild(profileLink);
        emptyMessage.appendChild(document.createTextNode('.'));
        root.innerHTML = '';
        root.appendChild(emptyMessage);
        return;
    }

    // All-time total is the sum of the calendar years (the rolling year overlaps them)
    var calendarYears = years.filter(function (year) {
        return year.key !== ROLLING_YEAR_KEY;
    });
    var allTimeTotal = 0;
    calendarYears.forEach(function (year) {
        allTimeTotal += year.total;
    });
    var firstYearLabel = (calendarYears.length > 0) ? calendarYears[calendarYears.length - 1].label : null;

    // "2026-03-04" -> Date at UTC midnight, which avoids local time zone day shifts
    function parseDay(dateText) {
        var parts = dateText.split('-');
        return new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
    }

    function cellLabel(day) {
        var date = parseDay(day[0]);
        var count = day[1];
        var countText = (count === 0) ? 'No' : formatNumber(count);
        return countText + ' contribution' + pluralSuffix(count) + ' on ' + MONTH_NAMES[date.getUTCMonth()] + ' ' + date.getUTCDate() + ', ' + date.getUTCFullYear();
    }

    root.innerHTML = '';

    var yearPicker = null;
    if (years.length > 1) {
        yearPicker = createElement('div', 'gh-contrib-years');
        yearPicker.setAttribute('role', 'group');
        yearPicker.setAttribute('aria-label', 'Choose a year');
        root.appendChild(yearPicker);
    }

    var summary = createElement('p', 'gh-contrib-summary');
    summary.setAttribute('aria-live', 'polite');
    root.appendChild(summary);

    var scroller = createElement('div', 'gh-contrib-scroll');
    root.appendChild(scroller);

    var legend = createElement('div', 'gh-contrib-legend');
    legend.setAttribute('aria-hidden', 'true');
    legend.appendChild(createElement('span', null, 'Less'));
    for (var level = 0; level < 5; level++) {
        legend.appendChild(createElement('span', 'gh-contrib-cell gh-l' + level));
    }
    legend.appendChild(createElement('span', null, 'More'));
    root.appendChild(legend);

    // One label at the first week of each month, dropping a label that would collide with the
    // next one (a partial month squeezed into one or two columns)
    function createMonthLabels(weeks, columnTemplate) {
        var monthStarts = [];
        var previousMonth = -1;
        weeks.forEach(function (week, weekIndex) {
            var month = parseDay(week[0][0]).getUTCMonth();
            if (month !== previousMonth) {
                monthStarts.push({ column: weekIndex, month: month });
                previousMonth = month;
            }
        });

        var months = createElement('div', 'gh-contrib-months');
        months.style.gridTemplateColumns = columnTemplate;
        monthStarts.forEach(function (monthStart, index) {
            var nextStart = monthStarts[index + 1];
            if (nextStart && ((nextStart.column - monthStart.column) < MIN_MONTH_LABEL_COLUMNS)) {
                return;
            }
            var label = createElement('span', null, MONTH_NAMES[monthStart.month]);
            label.style.gridColumn = String(monthStart.column + 1);
            label.style.gridRow = '1';
            months.appendChild(label);
        });
        return months;
    }

    function createDayLabels() {
        var days = createElement('div', 'gh-contrib-days');
        days.setAttribute('aria-hidden', 'true');
        ['', 'Mon', '', 'Wed', '', 'Fri', ''].forEach(function (dayName) {
            days.appendChild(createElement('span', null, dayName));
        });
        return days;
    }

    // Each square is placed explicitly by week column and weekday row
    function createGrid(weeks, columnTemplate) {
        var grid = createElement('div', 'gh-contrib-grid');
        grid.style.gridTemplateColumns = columnTemplate;
        weeks.forEach(function (week, weekIndex) {
            week.forEach(function (day) {
                var cell = createElement('span', 'gh-contrib-cell gh-l' + day[2]);
                cell.title = cellLabel(day);
                cell.style.gridColumn = String(weekIndex + 1);
                cell.style.gridRow = String(parseDay(day[0]).getUTCDay() + 1);
                grid.appendChild(cell);
            });
        });
        return grid;
    }

    function renderYear(year) {
        summary.innerHTML = '';
        summary.appendChild(createElement('strong', null, formatNumber(year.total)));
        summary.appendChild(document.createTextNode(' contribution' + pluralSuffix(year.total) + ' ' + periodText(year)));
        if ((calendarYears.length > 1) && firstYearLabel) {
            summary.appendChild(createElement('span', 'gh-contrib-alltime', ' · ' + formatNumber(allTimeTotal) + ' since ' + firstYearLabel));
        }

        var weeks = year.weeks;
        var columnTemplate = 'repeat(' + weeks.length + ', minmax(0, 1fr))';

        var chart = createElement('div', 'gh-contrib-chart');
        chart.setAttribute('role', 'img');
        chart.setAttribute('aria-label', year.total + ' GitHub contributions ' + periodText(year));
        chart.style.minWidth = ((weeks.length * MIN_COLUMN_PIXELS) + 30) + 'px';
        chart.appendChild(createMonthLabels(weeks, columnTemplate));
        chart.appendChild(createDayLabels());
        chart.appendChild(createGrid(weeks, columnTemplate));

        scroller.innerHTML = '';
        scroller.appendChild(chart);

        // On narrow screens start at the most recent weeks
        scroller.scrollLeft = scroller.scrollWidth;
    }

    var yearButtons = [];

    function selectYear(selectedIndex) {
        yearButtons.forEach(function (button, index) {
            button.setAttribute('aria-pressed', (index === selectedIndex) ? 'true' : 'false');
        });
        renderYear(years[selectedIndex]);
    }

    if (yearPicker) {
        years.forEach(function (year, index) {
            var button = createElement('button', 'gh-contrib-year', year.label);
            button.type = 'button';
            button.addEventListener('click', function () {
                selectYear(index);
            });
            yearPicker.appendChild(button);
            yearButtons.push(button);
        });
    }
    selectYear(0);
})();
