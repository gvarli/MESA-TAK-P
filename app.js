(function (root) {
  'use strict';

  const STORAGE_KEY = 'mesai_takip_records_v1';
  const LEAVE_RECORDS_KEY = 'mesai_takip_leaves_v1';
  const LEAVE_QUOTAS_KEY = 'mesai_takip_leave_quotas_v1';
  const STANDARD_DAY_MINUTES = 540; // 9 saat
  const LUNCH_START_MIN = 12 * 60 + 30; // 12:30 = 750
  const LUNCH_END_MIN = 13 * 60 + 30;   // 13:30 = 810

  const MONTH_NAMES_TR = [
    'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'
  ];

  const DAY_NAMES_TR = [
    'Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'
  ];

  /* =========================================================
     SAF HESAPLAMA VE YARDIMCI FONKSİYONLAR
     ========================================================= */

  function pad2(n) {
    return String(Math.abs(Math.trunc(n))).padStart(2, '0');
  }

  function parseDateLocal(dateStr) {
    if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return null;
    }
    const parts = dateStr.split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    if (
      d.getFullYear() !== parts[0] ||
      d.getMonth() !== parts[1] - 1 ||
      d.getDate() !== parts[2]
    ) {
      return null;
    }
    return d;
  }

  function getTodayISO() {
    const now = new Date();
    return (
      now.getFullYear() +
      '-' +
      pad2(now.getMonth() + 1) +
      '-' +
      pad2(now.getDate())
    );
  }

  function getCurrentMonthISO() {
    const now = new Date();
    return now.getFullYear() + '-' + pad2(now.getMonth() + 1);
  }

  function isWeekendDate(dateStr) {
    const d = parseDateLocal(dateStr);
    if (!d) return false;
    const day = d.getDay();
    return day === 0 || day === 6;
  }

  function getDayNameTR(dateStr) {
    const d = parseDateLocal(dateStr);
    return d ? DAY_NAMES_TR[d.getDay()] : '';
  }

  function formatDateTR(dateStr) {
    const d = parseDateLocal(dateStr);
    if (!d) return dateStr || '';
    return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '.' + d.getFullYear();
  }

  function formatMonthLabelTR(monthStr) {
    if (!/^\d{4}-\d{2}$/.test(monthStr)) return monthStr;
    const [y, m] = monthStr.split('-').map(Number);
    return (MONTH_NAMES_TR[m - 1] || '') + ' ' + y;
  }

  function parseTimeToMinutes(timeStr) {
    if (typeof timeStr !== 'string' || !/^\d{2}:\d{2}$/.test(timeStr)) {
      return NaN;
    }
    const [h, m] = timeStr.split(':').map(Number);
    if (h < 0 || h > 23 || m < 0 || m > 59) return NaN;
    return h * 60 + m;
  }

  function overlapMinutes(aStart, aEnd, bStart, bEnd) {
    if (aEnd <= aStart || bEnd <= bStart) return 0;
    return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
  }

  function netIntervalMinutes(startMin, endMin) {
    if (endMin <= startMin) return 0;
    const gross = endMin - startMin;
    const lunchOverlap = overlapMinutes(startMin, endMin, LUNCH_START_MIN, LUNCH_END_MIN);
    return gross - lunchOverlap;
  }

  function formatDurationHM(totalMinutes) {
    const sign = totalMinutes < 0 ? '-' : '';
    const abs = Math.round(Math.abs(totalMinutes));
    const hours = Math.floor(abs / 60);
    const mins = abs % 60;
    return sign + pad2(hours) + 's ' + pad2(mins) + 'dk';
  }

  function formatDecimalHours(totalMinutes, shortUnit) {
    const val = (totalMinutes / 60).toFixed(2).replace('.', ',');
    return val + (shortUnit ? ' sa' : ' saat');
  }

  function calculateWorkRecord(input) {
    const dateObj = parseDateLocal(input.date);
    if (!dateObj) {
      return { valid: false, error: 'Lütfen geçerli bir tarih seçin.' };
    }

    const entryMin = parseTimeToMinutes(input.entryTime);
    const exitMin = parseTimeToMinutes(input.exitTime);

    if (Number.isNaN(entryMin)) {
      return { valid: false, error: 'Lütfen geçerli bir giriş saati girin.' };
    }

    const hasEarlyLeave = Boolean(input.hasEarlyLeave);
    const returnStatus = input.returnStatus === 'no-return' ? 'no-return' : 'returned';

    let intervals = [];
    let effectiveExitTime = input.exitTime;
    let awayNetMinutes = 0;

    if (!hasEarlyLeave) {
      if (Number.isNaN(exitMin) || exitMin <= entryMin) {
        return { valid: false, error: 'Çıkış saati, giriş saatinden sonra olmalıdır.' };
      }
      intervals = [[entryMin, exitMin]];
    } else {
      const earlyOutMin = parseTimeToMinutes(input.earlyOutTime);
      if (Number.isNaN(earlyOutMin) || earlyOutMin <= entryMin) {
        return { valid: false, error: 'Erken çıkış saati, giriş saatinden sonra olmalıdır.' };
      }

      if (returnStatus === 'no-return') {
        intervals = [[entryMin, earlyOutMin]];
        effectiveExitTime = input.earlyOutTime;
        if (!Number.isNaN(exitMin) && exitMin > earlyOutMin) {
          awayNetMinutes = netIntervalMinutes(earlyOutMin, exitMin);
        }
      } else {
        const returnMin = parseTimeToMinutes(input.returnTime);
        if (Number.isNaN(returnMin) || returnMin <= earlyOutMin) {
          return { valid: false, error: 'Dönüş saati, erken çıkış saatinden sonra olmalıdır.' };
        }
        if (Number.isNaN(exitMin) || exitMin <= returnMin) {
          return { valid: false, error: 'Çıkış saati, dönüş saatinden sonra olmalıdır.' };
        }
        intervals = [
          [entryMin, earlyOutMin],
          [returnMin, exitMin]
        ];
        awayNetMinutes = netIntervalMinutes(earlyOutMin, returnMin);
      }
    }

    let grossMinutes = 0;
    let lunchDeductedMinutes = 0;

    for (const [s, e] of intervals) {
      grossMinutes += e - s;
      lunchDeductedMinutes += overlapMinutes(s, e, LUNCH_START_MIN, LUNCH_END_MIN);
    }

    const netWorkMinutes = grossMinutes - lunchDeductedMinutes;
    const weekend = isWeekendDate(input.date);

    let regularMinutes = 0;
    let weekdayOvertimeMinutes = 0;
    let weekendOvertimeMinutes = 0;
    let missingMinutes = 0;

    if (weekend) {
      weekendOvertimeMinutes = netWorkMinutes;
    } else {
      regularMinutes = Math.min(STANDARD_DAY_MINUTES, netWorkMinutes);
      weekdayOvertimeMinutes = Math.max(0, netWorkMinutes - STANDARD_DAY_MINUTES);
      missingMinutes = Math.max(0, STANDARD_DAY_MINUTES - netWorkMinutes);
    }

    return {
      valid: true,
      isWeekend: weekend,
      dayName: getDayNameTR(input.date),
      effectiveExitTime,
      grossMinutes,
      lunchDeductedMinutes,
      netWorkMinutes,
      regularMinutes,
      weekdayOvertimeMinutes,
      weekendOvertimeMinutes,
      missingMinutes,
      awayNetMinutes
    };
  }

  function aggregateRecords(records) {
    const totals = {
      count: records.length,
      totalNetMinutes: 0,
      totalRegularMinutes: 0,
      totalWeekdayOvertimeMinutes: 0,
      totalWeekendOvertimeMinutes: 0,
      totalOvertimeMinutes: 0,
      totalMissingMinutes: 0,
      totalLunchDeductedMinutes: 0,
      netBalanceMinutes: 0
    };

    for (const rec of records) {
      totals.totalNetMinutes += rec.netWorkMinutes || 0;
      totals.totalRegularMinutes += rec.regularMinutes || 0;
      totals.totalWeekdayOvertimeMinutes += rec.weekdayOvertimeMinutes || 0;
      totals.totalWeekendOvertimeMinutes += rec.weekendOvertimeMinutes || 0;
      totals.totalMissingMinutes += rec.missingMinutes || 0;
      totals.totalLunchDeductedMinutes += rec.lunchDeductedMinutes || 0;
    }

    totals.totalOvertimeMinutes =
      totals.totalWeekdayOvertimeMinutes + totals.totalWeekendOvertimeMinutes;

    totals.netBalanceMinutes =
      totals.totalOvertimeMinutes - totals.totalMissingMinutes;

    return totals;
  }

  function filterRecordsByPeriod(records, periodMode, selectedYear, selectedMonthNum) {
    if (periodMode === 'all') {
      return records.slice();
    }
    const yearStr = String(selectedYear);
    if (periodMode === 'year') {
      return records.filter((r) => r.date.startsWith(yearStr + '-'));
    }
    const ymPrefix = yearStr + '-' + pad2(selectedMonthNum);
    return records.filter((r) => r.date.startsWith(ymPrefix));
  }

  function getPeriodLabel(periodMode, selectedYear, selectedMonthNum) {
    if (periodMode === 'all') return 'Tüm Zamanlar';
    if (periodMode === 'year') return selectedYear + ' Yılı (Tamamı)';
    const mName = MONTH_NAMES_TR[selectedMonthNum - 1] || '';
    return selectedYear + ' Yılı ' + selectedMonthNum + '. Ay (' + mName + ')';
  }

  function formatLeaveDays(days) {
    const rounded = Math.round((Number(days) || 0) * 2) / 2;
    const str = Number.isInteger(rounded)
      ? String(rounded)
      : rounded.toFixed(1).replace('.', ',');
    return str + ' gün';
  }

  function calculateLeaveEntry(input) {
    const startStr = input.startDate;
    const endStr = input.endDate || startStr;
    const startObj = parseDateLocal(startStr);
    const endObj = parseDateLocal(endStr);

    if (!startObj || !endObj) {
      return { valid: false, error: 'Lütfen geçerli izin başlangıç ve bitiş tarihi seçin.' };
    }
    if (endObj.getTime() < startObj.getTime()) {
      return { valid: false, error: 'İzin bitiş tarihi, başlangıç tarihinden önce olamaz.' };
    }

    const totalCalendarDays =
      Math.round((endObj.getTime() - startObj.getTime()) / 86400000) + 1;
    if (totalCalendarDays > 366) {
      return { valid: false, error: 'Tek seferde en fazla 366 günlük aralık girilebilir.' };
    }

    const excludeWeekends = input.excludeWeekends !== false;
    const isHalfDay = Boolean(input.isHalfDay);

    if (isHalfDay && startStr !== endStr) {
      return {
        valid: false,
        error: 'Yarım gün (0,5) yalnızca tek günlük izinlerde seçilebilir.'
      };
    }

    const effectiveDates = [];
    const daysByYear = {};
    let weekendDaysSkipped = 0;

    for (let i = 0; i < totalCalendarDays; i++) {
      const cur = new Date(
        startObj.getFullYear(),
        startObj.getMonth(),
        startObj.getDate() + i
      );
      const dayOfWeek = cur.getDay();
      const weekend = dayOfWeek === 0 || dayOfWeek === 6;
      if (excludeWeekends && weekend) {
        weekendDaysSkipped += 1;
        continue;
      }
      const iso =
        cur.getFullYear() + '-' + pad2(cur.getMonth() + 1) + '-' + pad2(cur.getDate());
      effectiveDates.push(iso);
      const yr = String(cur.getFullYear());
      const inc = isHalfDay ? 0.5 : 1;
      daysByYear[yr] = (daysByYear[yr] || 0) + inc;
    }

    if (effectiveDates.length === 0) {
      return {
        valid: false,
        error:
          'Seçilen tarihler hafta sonuna denk geliyor (0 iş günü). Hafta sonunu dahil etmek için seçeneği kapatın.'
      };
    }

    const daysCount = isHalfDay ? 0.5 : effectiveDates.length;

    return {
      valid: true,
      startDate: startStr,
      endDate: endStr,
      excludeWeekends,
      isHalfDay,
      effectiveDates,
      daysCount,
      daysByYear,
      totalCalendarDays,
      weekendDaysSkipped
    };
  }

  function calculateLeaveSummary(leaveQuotas, leaveRecords, periodMode, selectedYear, selectedMonthNum) {
    const quotas = leaveQuotas || {};
    const records = Array.isArray(leaveRecords) ? leaveRecords : [];

    if (periodMode === 'all') {
      let quota = 0;
      for (const key of Object.keys(quotas)) {
        quota += Number(quotas[key]) || 0;
      }
      let used = 0;
      for (const r of records) {
        used += Number(r.daysCount) || 0;
      }
      return {
        scopeLabel: 'Tüm Yıllar',
        quota: Math.round(quota * 2) / 2,
        used: Math.round(used * 2) / 2,
        monthUsed: 0,
        remaining: Math.round((quota - used) * 2) / 2,
        records: records.slice()
      };
    }

    const yearStr = String(selectedYear);
    const quota = Number(quotas[yearStr]) || 0;
    const yearRecords = [];
    let used = 0;
    let monthUsed = 0;
    const ymPrefix = yearStr + '-' + pad2(selectedMonthNum);

    for (const r of records) {
      const yDays = r.daysByYear && r.daysByYear[yearStr] ? Number(r.daysByYear[yearStr]) : 0;
      if (yDays > 0) {
        used += yDays;
        yearRecords.push(r);
        if (periodMode === 'month' && Array.isArray(r.effectiveDates)) {
          for (const dStr of r.effectiveDates) {
            if (dStr.startsWith(ymPrefix)) {
              monthUsed += r.isHalfDay ? 0.5 : 1;
            }
          }
        }
      }
    }

    return {
      scopeLabel: yearStr + ' Yılı',
      quota: Math.round(quota * 2) / 2,
      used: Math.round(used * 2) / 2,
      monthUsed: Math.round(monthUsed * 2) / 2,
      remaining: Math.round((quota - used) * 2) / 2,
      records: yearRecords
    };
  }

  /* =========================================================
     NODE.JS TEST ORTAMI İÇİN DIŞA AKTARIM
     ========================================================= */
  const api = {
    STANDARD_DAY_MINUTES,
    LUNCH_START_MIN,
    LUNCH_END_MIN,
    parseDateLocal,
    isWeekendDate,
    getDayNameTR,
    formatDateTR,
    formatMonthLabelTR,
    parseTimeToMinutes,
    overlapMinutes,
    netIntervalMinutes,
    formatDurationHM,
    formatDecimalHours,
    calculateWorkRecord,
    aggregateRecords,
    filterRecordsByPeriod,
    getPeriodLabel,
    formatLeaveDays,
    calculateLeaveEntry,
    calculateLeaveSummary
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  /* =========================================================
     TARAYICI UYGULAMA DURUMU VE DOM
     ========================================================= */

  const nowInit = new Date();
  const state = {
    records: [],
    leaveRecords: [],
    leaveQuotas: {},
    periodMode: 'month', // 'month' | 'year' | 'all'
    selectedYear: nowInit.getFullYear(),
    selectedMonthNum: nowInit.getMonth() + 1,
    activeChartTab: 'bar', // 'bar' | 'doughnut'
    barGranularity: 'daily', // 'daily' | 'weekly' | 'monthly'
    listFilter: 'all', // 'all' | 'overtime' | 'missing' | 'weekend'
    searchQuery: '',
    returnStatus: 'returned', // 'returned' | 'no-return'
    editingId: null,
    editingLeaveId: null,
    pendingConfirmAction: null,
    chartInstance: null,
    toastTimer: null
  };

  const els = {};

  function cacheElements() {
    const ids = [
      'storage-dot', 'offline-badge', 'btn-backup-open', 'btn-pdf-export',
      'month-nav-group', 'btn-prev-period', 'btn-next-period',
      'select-year', 'select-month', 'all-time-label',
      'btn-mode-month', 'btn-mode-year', 'btn-mode-all',
      'kpi-total-ot-hm', 'kpi-total-ot-dec',
      'kpi-missing-hm', 'kpi-missing-dec',
      'kpi-weekday-ot-hm', 'kpi-weekday-ot-dec',
      'kpi-weekend-ot-hm', 'kpi-weekend-ot-dec',
      'kpi-balance-text',
      'top-leave-title', 'top-leave-sub', 'top-leave-remaining', 'top-leave-progress',
      'form-section', 'form-heading', 'btn-fill-standard', 'entry-form',
      'editing-id', 'edit-banner', 'btn-cancel-edit', 'btn-cancel-edit-bottom',
      'input-date', 'day-type-badge', 'input-entry-time', 'input-exit-time',
      'exit-locked-hint', 'input-has-early-leave', 'early-leave-details',
      'btn-status-returned', 'btn-status-no-return',
      'input-early-out-time', 'input-return-time', 'return-time-group',
      'input-note', 'live-preview', 'preview-lunch-badge',
      'preview-ot-box', 'preview-ot-label', 'preview-ot-val', 'preview-ot-sub',
      'preview-missing-box', 'preview-missing-val', 'preview-missing-sub',
      'form-error', 'btn-submit',
      'tab-chart-bar', 'tab-chart-doughnut', 'bar-granularity-controls',
      'btn-gran-daily', 'btn-gran-weekly', 'btn-gran-monthly',
      'chart-stage', 'chart-canvas-wrap',
      'main-chart', 'chart-empty', 'chart-legend-summary',
      'records-count', 'records-period-desc', 'input-search', 'records-list',
      'leave-section', 'leave-count', 'leave-period-desc',
      'label-leave-quota', 'input-leave-quota', 'btn-save-quota',
      'leave-stat-quota', 'leave-stat-used', 'leave-stat-month-used',
      'leave-stat-remaining-box', 'leave-stat-remaining',
      'leave-form', 'editing-leave-id', 'leave-edit-banner', 'btn-cancel-leave-edit',
      'leave-start-date', 'leave-end-date', 'leave-exclude-weekends',
      'leave-half-day-row', 'leave-half-day', 'leave-note',
      'leave-preview-detail', 'leave-preview-days', 'leave-preview-range',
      'leave-preview-after-box', 'leave-preview-after', 'leave-preview-after-sub',
      'leave-error', 'btn-leave-submit', 'btn-leave-cancel-bottom', 'leave-list',
      'backup-modal', 'btn-backup-close', 'btn-export-csv', 'btn-export-json',
      'input-import-json', 'btn-clear-all',
      'confirm-modal', 'confirm-modal-title', 'confirm-modal-message',
      'btn-confirm-cancel', 'btn-confirm-ok',
      'toast', 'print-report'
    ];
    for (const id of ids) {
      els[id] = document.getElementById(id);
    }
  }

  function escapeHTML(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message) {
    els['toast'].textContent = message;
    els['toast'].classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els['toast'].classList.add('hidden');
    }, 3000);
  }

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'rec_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  }

  /* =========================================================
     LOCALSTORAGE KALICILIK
     ========================================================= */

  function loadRecords() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(recalculateStoredRecord).filter(Boolean);
    } catch (_) {
      return [];
    }
  }

  function recalculateStoredRecord(raw) {
    if (!raw || !raw.date) return null;
    const calc = calculateWorkRecord({
      date: raw.date,
      entryTime: raw.entryTime || '08:00',
      exitTime: raw.exitTime || '18:00',
      hasEarlyLeave: Boolean(raw.hasEarlyLeave),
      returnStatus: raw.returnStatus || 'returned',
      earlyOutTime: raw.earlyOutTime || '15:00',
      returnTime: raw.returnTime || '16:30'
    });
    if (!calc.valid) return null;
    return {
      id: raw.id || generateId(),
      date: raw.date,
      entryTime: raw.entryTime,
      exitTime: raw.exitTime,
      hasEarlyLeave: Boolean(raw.hasEarlyLeave),
      returnStatus: raw.returnStatus === 'no-return' ? 'no-return' : 'returned',
      earlyOutTime: raw.earlyOutTime || '',
      returnTime: raw.returnTime || '',
      note: String(raw.note || '').slice(0, 120),
      createdAt: raw.createdAt || Date.now(),
      updatedAt: raw.updatedAt || Date.now(),
      ...calc
    };
  }

  function saveRecords() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.records));
    } catch (err) {
      showToast('Kayıt cihaz hafızasına yazılamadı!');
    }
  }

  function loadLeaveQuotas() {
    try {
      const raw = localStorage.getItem(LEAVE_QUOTAS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const clean = {};
      for (const k of Object.keys(parsed)) {
        if (/^\d{4}$/.test(k)) {
          const val = Number(parsed[k]);
          if (Number.isFinite(val) && val >= 0) {
            clean[k] = Math.round(val * 2) / 2;
          }
        }
      }
      return clean;
    } catch (_) {
      return {};
    }
  }

  function saveLeaveQuotas() {
    try {
      localStorage.setItem(LEAVE_QUOTAS_KEY, JSON.stringify(state.leaveQuotas));
    } catch (_) {
      showToast('İzin hakkı cihaz hafızasına yazılamadı!');
    }
  }

  function recalculateStoredLeave(raw) {
    if (!raw || !raw.startDate) return null;
    const calc = calculateLeaveEntry({
      startDate: raw.startDate,
      endDate: raw.endDate || raw.startDate,
      excludeWeekends: raw.excludeWeekends !== false,
      isHalfDay: Boolean(raw.isHalfDay)
    });
    if (!calc.valid) return null;
    return {
      id: raw.id || generateId(),
      note: String(raw.note || '').slice(0, 120),
      createdAt: raw.createdAt || Date.now(),
      updatedAt: raw.updatedAt || Date.now(),
      ...calc
    };
  }

  function loadLeaveRecords() {
    try {
      const raw = localStorage.getItem(LEAVE_RECORDS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.map(recalculateStoredLeave).filter(Boolean);
    } catch (_) {
      return [];
    }
  }

  function saveLeaveRecords() {
    try {
      localStorage.setItem(LEAVE_RECORDS_KEY, JSON.stringify(state.leaveRecords));
    } catch (_) {
      showToast('İzin kayıtları cihaz hafızasına yazılamadı!');
    }
  }

  function sortRecordsDesc(list) {
    return list.slice().sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
  }

  function sortRecordsAsc(list) {
    return list.slice().sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
  }

  function getPeriodRecords() {
    return sortRecordsDesc(
      filterRecordsByPeriod(
        state.records,
        state.periodMode,
        state.selectedYear,
        state.selectedMonthNum
      )
    );
  }

  /* =========================================================
     FORM YÖNETİMİ VE CANLI ÖNİZLEME
     ========================================================= */

  function readFormValues() {
    return {
      date: els['input-date'].value,
      entryTime: els['input-entry-time'].value,
      exitTime: els['input-exit-time'].value,
      hasEarlyLeave: els['input-has-early-leave'].checked,
      returnStatus: state.returnStatus,
      earlyOutTime: els['input-early-out-time'].value,
      returnTime: els['input-return-time'].value,
      note: els['input-note'].value.trim()
    };
  }

  function updateDayBadge() {
    const dateVal = els['input-date'].value;
    const badge = els['day-type-badge'];
    const d = parseDateLocal(dateVal);
    if (!d) {
      badge.textContent = 'Geçersiz Tarih';
      badge.classList.remove('weekend');
      return;
    }
    const dayName = DAY_NAMES_TR[d.getDay()];
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    if (weekend) {
      badge.textContent = dayName + ' • Hafta Sonu (1:1 Mesai)';
      badge.classList.add('weekend');
    } else {
      badge.textContent = dayName + ' • Hafta İçi';
      badge.classList.remove('weekend');
    }
  }

  function syncEarlyLeaveUI() {
    const hasEarly = els['input-has-early-leave'].checked;
    els['early-leave-details'].classList.toggle('hidden', !hasEarly);

    const isNoReturn = hasEarly && state.returnStatus === 'no-return';
    els['return-time-group'].classList.toggle('hidden', isNoReturn);
    els['input-exit-time'].disabled = isNoReturn;
    els['exit-locked-hint'].classList.toggle('hidden', !isNoReturn);

    els['btn-status-returned'].classList.toggle('active', state.returnStatus === 'returned');
    els['btn-status-no-return'].classList.toggle('active', state.returnStatus === 'no-return');
  }

  function updateLivePreview() {
    updateDayBadge();
    syncEarlyLeaveUI();

    const values = readFormValues();
    const calc = calculateWorkRecord(values);
    const errBox = els['form-error'];
    const otBox = els['preview-ot-box'];
    const missBox = els['preview-missing-box'];

    otBox.classList.remove('is-success', 'is-indigo');
    missBox.classList.remove('is-danger');

    if (!calc.valid) {
      errBox.textContent = calc.error;
      errBox.classList.remove('hidden');
      els['preview-ot-label'].textContent = 'Fazla Mesai';
      els['preview-ot-val'].textContent = '--';
      els['preview-ot-sub'].textContent = 'Saat kontrolü';
      els['preview-missing-val'].textContent = '--';
      els['preview-missing-sub'].textContent = 'Saat kontrolü';
      els['preview-lunch-badge'].textContent = 'Öğle molası: --';
      return calc;
    }

    errBox.classList.add('hidden');
    els['preview-lunch-badge'].textContent =
      'Öğle molası: ' + calc.lunchDeductedMinutes + ' dk düşüldü';

    const otMinutes = calc.isWeekend
      ? calc.weekendOvertimeMinutes
      : calc.weekdayOvertimeMinutes;

    if (calc.isWeekend) {
      otBox.classList.add('is-success');
      els['preview-ot-label'].textContent = 'Hafta Sonu Mesaisi';
      els['preview-ot-val'].textContent = formatDurationHM(otMinutes);
      els['preview-ot-sub'].textContent = formatDecimalHours(otMinutes) + ' (1:1)';
    } else {
      if (otMinutes > 0) otBox.classList.add('is-indigo');
      els['preview-ot-label'].textContent = 'Hafta İçi Fazla Mesai';
      els['preview-ot-val'].textContent = formatDurationHM(otMinutes);
      els['preview-ot-sub'].textContent =
        otMinutes > 0
          ? formatDecimalHours(otMinutes) + ' (9s üstü)'
          : '0,00 saat';
    }

    if (calc.missingMinutes > 0) {
      missBox.classList.add('is-danger');
    }
    els['preview-missing-val'].textContent = formatDurationHM(calc.missingMinutes);
    els['preview-missing-sub'].textContent =
      calc.missingMinutes > 0
        ? formatDecimalHours(calc.missingMinutes) + ' (9s altı)'
        : 'Eksik yok';

    return calc;
  }

  function resetForm(keepDate) {
    state.editingId = null;
    els['editing-id'].value = '';
    els['edit-banner'].classList.add('hidden');
    els['form-heading'].textContent = 'Hızlı Mesai / Çıkış Kaydı';
    els['btn-submit'].textContent = 'Kaydı Ekle';
    els['btn-cancel-edit-bottom'].classList.add('hidden');

    if (!keepDate) {
      els['input-date'].value = getTodayISO();
    }
    els['input-entry-time'].value = '08:00';
    els['input-exit-time'].value = '18:00';
    els['input-has-early-leave'].checked = false;
    state.returnStatus = 'returned';
    els['input-early-out-time'].value = '15:00';
    els['input-return-time'].value = '16:30';
    els['input-note'].value = '';

    updateLivePreview();
  }

  function startEditRecord(id) {
    const rec = state.records.find((r) => r.id === id);
    if (!rec) return;

    state.editingId = rec.id;
    els['editing-id'].value = rec.id;
    els['edit-banner'].classList.remove('hidden');
    els['form-heading'].textContent = 'Kaydı Düzenle';
    els['btn-submit'].textContent = 'Değişiklikleri Kaydet';
    els['btn-cancel-edit-bottom'].classList.remove('hidden');

    els['input-date'].value = rec.date;
    els['input-entry-time'].value = rec.entryTime;
    els['input-exit-time'].value = rec.exitTime || '18:00';
    els['input-has-early-leave'].checked = Boolean(rec.hasEarlyLeave);
    state.returnStatus = rec.returnStatus === 'no-return' ? 'no-return' : 'returned';
    els['input-early-out-time'].value = rec.earlyOutTime || '15:00';
    els['input-return-time'].value = rec.returnTime || '16:30';
    els['input-note'].value = rec.note || '';

    updateLivePreview();
    els['form-section'].scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function handleFormSubmit(e) {
    e.preventDefault();
    const values = readFormValues();
    const calc = updateLivePreview();
    if (!calc.valid) {
      showToast(calc.error);
      return;
    }

    const now = Date.now();
    const recordData = {
      id: state.editingId || generateId(),
      date: values.date,
      entryTime: values.entryTime,
      exitTime: values.exitTime,
      hasEarlyLeave: values.hasEarlyLeave,
      returnStatus: values.returnStatus,
      earlyOutTime: values.hasEarlyLeave ? values.earlyOutTime : '',
      returnTime:
        values.hasEarlyLeave && values.returnStatus === 'returned'
          ? values.returnTime
          : '',
      note: values.note,
      updatedAt: now,
      ...calc
    };

    if (state.editingId) {
      const idx = state.records.findIndex((r) => r.id === state.editingId);
      if (idx !== -1) {
        recordData.createdAt = state.records[idx].createdAt || now;
        state.records[idx] = recordData;
      }
      showToast('Kayıt güncellendi.');
    } else {
      recordData.createdAt = now;
      state.records.push(recordData);
      showToast('Yeni kayıt eklendi.');
    }

    // Seçili ay veya yıl modundaysa ve kullanıcı başka döneme kayıt girdiyse o döneme geç
    const recYear = Number(values.date.slice(0, 4));
    const recMonth = Number(values.date.slice(5, 7));
    if (state.periodMode === 'month') {
      state.selectedYear = recYear;
      state.selectedMonthNum = recMonth;
    } else if (state.periodMode === 'year') {
      state.selectedYear = recYear;
    }

    saveRecords();
    resetForm(true);
    renderAll();
  }

  /* =========================================================
     ARAYÜZ GÜNCELLEME (KPI + LİSTE + DÖNEM)
     ========================================================= */

  function populatePeriodSelects() {
    const currentYear = new Date().getFullYear();
    const yearSet = new Set();
    for (let y = currentYear - 5; y <= currentYear + 2; y++) {
      yearSet.add(y);
    }
    yearSet.add(state.selectedYear);
    for (const rec of state.records) {
      const ry = Number(rec.date.slice(0, 4));
      if (!Number.isNaN(ry)) yearSet.add(ry);
    }
    for (const lrec of state.leaveRecords) {
      if (lrec.daysByYear) {
        for (const ly of Object.keys(lrec.daysByYear)) {
          const n = Number(ly);
          if (!Number.isNaN(n)) yearSet.add(n);
        }
      }
    }
    for (const qy of Object.keys(state.leaveQuotas)) {
      const n = Number(qy);
      if (!Number.isNaN(n)) yearSet.add(n);
    }
    const years = Array.from(yearSet).sort((a, b) => b - a);
    els['select-year'].innerHTML = years
      .map((y) => '<option value="' + y + '">' + y + ' Yılı</option>')
      .join('');
    els['select-year'].value = String(state.selectedYear);

    els['select-month'].innerHTML = MONTH_NAMES_TR
      .map((name, idx) => {
        const mNum = idx + 1;
        return '<option value="' + mNum + '">' + mNum + '. Ay (' + name + ')</option>';
      })
      .join('');
    els['select-month'].value = String(state.selectedMonthNum);
  }

  function renderPeriodControls() {
    populatePeriodSelects();

    const isMonth = state.periodMode === 'month';
    const isYear = state.periodMode === 'year';
    const isAll = state.periodMode === 'all';

    els['btn-mode-month'].classList.toggle('active', isMonth);
    els['btn-mode-year'].classList.toggle('active', isYear);
    els['btn-mode-all'].classList.toggle('active', isAll);

    els['month-nav-group'].classList.toggle('is-disabled', isAll);
    els['btn-prev-period'].disabled = isAll;
    els['btn-next-period'].disabled = isAll;

    els['select-year'].classList.toggle('hidden', isAll);
    els['select-month'].classList.toggle('hidden', !isMonth);
    els['all-time-label'].classList.toggle('hidden', !isAll);

    const periodLabel = getPeriodLabel(
      state.periodMode,
      state.selectedYear,
      state.selectedMonthNum
    );
    els['records-period-desc'].textContent = periodLabel + ' kayıtları';
  }

  function renderKPIs(periodRecords) {
    const totals = aggregateRecords(periodRecords);

    els['kpi-total-ot-hm'].textContent = formatDurationHM(totals.totalOvertimeMinutes);
    els['kpi-total-ot-dec'].textContent =
      formatDecimalHours(totals.totalOvertimeMinutes) + ' • ' + totals.count + ' kayıt';

    els['kpi-missing-hm'].textContent = formatDurationHM(totals.totalMissingMinutes);
    els['kpi-missing-dec'].textContent =
      formatDecimalHours(totals.totalMissingMinutes) + ' (Erken Çıkış)';

    els['kpi-weekday-ot-hm'].textContent = formatDurationHM(totals.totalWeekdayOvertimeMinutes);
    els['kpi-weekday-ot-dec'].textContent =
      formatDecimalHours(totals.totalWeekdayOvertimeMinutes) + ' (9s üstü)';

    els['kpi-weekend-ot-hm'].textContent = formatDurationHM(totals.totalWeekendOvertimeMinutes);
    els['kpi-weekend-ot-dec'].textContent =
      formatDecimalHours(totals.totalWeekendOvertimeMinutes) + ' (1\'e 1)';

    const balEl = els['kpi-balance-text'];
    balEl.classList.remove('positive', 'negative');
    const bal = totals.netBalanceMinutes;
    const prefix = bal > 0 ? '+' : '';
    balEl.textContent =
      prefix + formatDurationHM(bal) + ' (' + prefix + formatDecimalHours(bal, true) + ')';
    if (bal > 0) balEl.classList.add('positive');
    else if (bal < 0) balEl.classList.add('negative');
  }

  function filterRecordsForList(periodRecords) {
    const q = state.searchQuery.trim().toLowerCase();
    return periodRecords.filter((rec) => {
      if (state.listFilter === 'overtime') {
        if (rec.weekdayOvertimeMinutes <= 0 && rec.weekendOvertimeMinutes <= 0) return false;
      } else if (state.listFilter === 'missing') {
        if (rec.missingMinutes <= 0) return false;
      } else if (state.listFilter === 'weekend') {
        if (!rec.isWeekend) return false;
      }

      if (q) {
        const hay = [
          formatDateTR(rec.date),
          rec.dayName,
          rec.note || '',
          rec.entryTime,
          rec.effectiveExitTime
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }

  function renderRecordsList(periodRecords) {
    const filtered = filterRecordsForList(periodRecords);
    els['records-count'].textContent = String(filtered.length);

    if (filtered.length === 0) {
      els['records-list'].innerHTML =
        '<div class="empty-records">' +
        '<strong>Kayıt bulunamadı</strong><br>' +
        '<small>Seçili dönem veya filtre için görüntülenecek mesai kaydı yok.</small>' +
        '</div>';
      return;
    }

    const html = filtered
      .map((rec) => {
        let cardClass = 'record-item';
        if (rec.isWeekend) cardClass += ' is-weekend';
        else if (rec.missingMinutes > 0) cardClass += ' is-missing';
        else if (rec.weekdayOvertimeMinutes > 0) cardClass += ' is-overtime';

        const badges = [];
        if (rec.isWeekend) {
          badges.push('<span class="badge badge-weekend">Hafta Sonu</span>');
        }
        if (rec.hasEarlyLeave) {
          badges.push(
            '<span class="badge badge-early">' +
              (rec.returnStatus === 'no-return' ? 'Erken Çıkış • Dönüş Yok' : 'Ara Çıkış • Döndü') +
            '</span>'
          );
        }
        if (rec.weekdayOvertimeMinutes > 0) {
          badges.push('<span class="badge badge-overtime">Fazla Mesai</span>');
        }
        if (rec.missingMinutes > 0) {
          badges.push('<span class="badge badge-missing">Eksik Süre</span>');
        }
        if (!rec.isWeekend && rec.weekdayOvertimeMinutes === 0 && rec.missingMinutes === 0) {
          badges.push('<span class="badge badge-standard">Tam Gün</span>');
        }

        let earlyInfoHtml = '';
        if (rec.hasEarlyLeave) {
          if (rec.returnStatus === 'no-return') {
            earlyInfoHtml =
              '<div class="record-early-info">Erken Çıkış: ' +
              escapeHTML(rec.earlyOutTime) +
              ' (Gün sonuna kadar dönüş yok)</div>';
          } else {
            earlyInfoHtml =
              '<div class="record-early-info">Ara Çıkış: ' +
              escapeHTML(rec.earlyOutTime) +
              ' – ' +
              escapeHTML(rec.returnTime) +
              ' (Net kayıp: ' +
              formatDurationHM(rec.awayNetMinutes || 0) +
              ')</div>';
          }
        }

        // İlk hücre: Fazla Mesai (H.İçi veya H.Sonu), ikinci: Eksik Süre, üçüncü: Mola Kesintisi
        const otLabel = rec.isWeekend ? 'H. Sonu Mesaisi' : 'H. İçi Mesai';
        const otMinutes = rec.isWeekend
          ? rec.weekendOvertimeMinutes
          : rec.weekdayOvertimeMinutes;
        const otClass =
          otMinutes > 0 ? (rec.isWeekend ? 'is-success' : 'is-indigo') : '';
        const missClass = rec.missingMinutes > 0 ? 'is-danger' : '';

        const noteHtml = rec.note
          ? '<div class="record-note">📝 ' + escapeHTML(rec.note) + '</div>'
          : '';

        return (
          '<article class="' + cardClass + '" data-id="' + escapeHTML(rec.id) + '">' +
            '<div class="record-top">' +
              '<div class="record-date-wrap">' +
                '<span class="record-date">' + escapeHTML(formatDateTR(rec.date)) + ' • ' + escapeHTML(rec.dayName) + '</span>' +
                '<span class="record-shift">Giriş–Çıkış: ' + escapeHTML(rec.entryTime) + ' – ' + escapeHTML(rec.effectiveExitTime) + '</span>' +
              '</div>' +
              '<div class="record-badges">' + badges.join('') + '</div>' +
            '</div>' +
            earlyInfoHtml +
            '<div class="record-metrics">' +
              '<div class="metric-cell ' + otClass + '">' +
                '<span>' + otLabel + '</span>' +
                '<strong>' + formatDurationHM(otMinutes) + '</strong>' +
                '<small>' + formatDecimalHours(otMinutes, true) + '</small>' +
              '</div>' +
              '<div class="metric-cell ' + missClass + '">' +
                '<span>Eksik Süre</span>' +
                '<strong>' + formatDurationHM(rec.missingMinutes) + '</strong>' +
                '<small>' + formatDecimalHours(rec.missingMinutes, true) + '</small>' +
              '</div>' +
              '<div class="metric-cell">' +
                '<span>Mola Kesintisi</span>' +
                '<strong>' + rec.lunchDeductedMinutes + ' dk</strong>' +
                '<small>12:30–13:30</small>' +
              '</div>' +
            '</div>' +
            noteHtml +
            '<div class="record-actions">' +
              '<button type="button" class="btn btn-outline btn-sm btn-edit-record" data-id="' + escapeHTML(rec.id) + '">✏️ Düzenle</button>' +
              '<button type="button" class="btn btn-danger-outline btn-sm btn-delete-record" data-id="' + escapeHTML(rec.id) + '">🗑️ Sil</button>' +
            '</div>' +
          '</article>'
        );
      })
      .join('');

    els['records-list'].innerHTML = html;
  }

  /* =========================================================
     GRAFİKLER (CHART.JS + OFFLINE CANVAS FALLBACK)
     ========================================================= */

  function buildDailySeries(recordsAsc) {
    // Aynı tarihe birden fazla kayıt varsa gün bazında birleştir
    const map = new Map();
    for (const r of recordsAsc) {
      if (!map.has(r.date)) {
        map.set(r.date, {
          label: r.date.slice(8, 10) + '.' + r.date.slice(5, 7),
          netHours: 0,
          weekendHours: 0,
          overtimeHours: 0,
          missingHours: 0
        });
      }
      const item = map.get(r.date);
      item.netHours += r.netWorkMinutes / 60;
      item.weekendHours += r.weekendOvertimeMinutes / 60;
      item.overtimeHours += r.weekdayOvertimeMinutes / 60;
      item.missingHours += r.missingMinutes / 60;
    }
    const items = Array.from(map.values());
    // Çok fazla gün varsa son 14 günü göster (mobilde okunabilirlik)
    const sliced = items.length > 14 ? items.slice(-14) : items;
    return {
      labels: sliced.map((i) => i.label),
      net: sliced.map((i) => Number(i.netHours.toFixed(2))),
      weekend: sliced.map((i) => Number(i.weekendHours.toFixed(2))),
      overtime: sliced.map((i) => Number(i.overtimeHours.toFixed(2))),
      missing: sliced.map((i) => Number(i.missingHours.toFixed(2)))
    };
  }

  function getWeekKey(dateStr) {
    const d = parseDateLocal(dateStr);
    if (!d) return dateStr;
    const day = d.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMonday);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    const key =
      monday.getFullYear() + '-' + pad2(monday.getMonth() + 1) + '-' + pad2(monday.getDate());
    const label =
      pad2(monday.getDate()) + '.' + pad2(monday.getMonth() + 1) +
      '–' +
      pad2(sunday.getDate()) + '.' + pad2(sunday.getMonth() + 1);
    return { key, label };
  }

  function buildWeeklySeries(recordsAsc) {
    const map = new Map();
    for (const r of recordsAsc) {
      const { key, label } = getWeekKey(r.date);
      if (!map.has(key)) {
        map.set(key, {
          label,
          netHours: 0,
          weekendHours: 0,
          overtimeHours: 0,
          missingHours: 0
        });
      }
      const item = map.get(key);
      item.netHours += r.netWorkMinutes / 60;
      item.weekendHours += r.weekendOvertimeMinutes / 60;
      item.overtimeHours += r.weekdayOvertimeMinutes / 60;
      item.missingHours += r.missingMinutes / 60;
    }
    const items = Array.from(map.values());
    const sliced = items.length > 8 ? items.slice(-8) : items;
    return {
      labels: sliced.map((i) => i.label),
      net: sliced.map((i) => Number(i.netHours.toFixed(2))),
      weekend: sliced.map((i) => Number(i.weekendHours.toFixed(2))),
      overtime: sliced.map((i) => Number(i.overtimeHours.toFixed(2))),
      missing: sliced.map((i) => Number(i.missingHours.toFixed(2)))
    };
  }

  function buildMonthlySeries(recordsAsc) {
    const shortMonths = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
    const map = new Map();

    if (state.periodMode === 'year') {
      for (let m = 1; m <= 12; m++) {
        const key = state.selectedYear + '-' + pad2(m);
        map.set(key, {
          label: shortMonths[m - 1],
          weekendHours: 0,
          overtimeHours: 0,
          missingHours: 0
        });
      }
    }

    for (const r of recordsAsc) {
      const ym = r.date.slice(0, 7);
      if (!map.has(ym)) {
        const yShort = ym.slice(2, 4);
        const mIdx = Number(ym.slice(5, 7)) - 1;
        map.set(ym, {
          label: (shortMonths[mIdx] || ym) + ' ' + yShort,
          weekendHours: 0,
          overtimeHours: 0,
          missingHours: 0
        });
      }
      const item = map.get(ym);
      item.weekendHours += r.weekendOvertimeMinutes / 60;
      item.overtimeHours += r.weekdayOvertimeMinutes / 60;
      item.missingHours += r.missingMinutes / 60;
    }

    const items = Array.from(map.values());
    const sliced = items.length > 14 ? items.slice(-14) : items;
    return {
      labels: sliced.map((i) => i.label),
      weekend: sliced.map((i) => Number(i.weekendHours.toFixed(2))),
      overtime: sliced.map((i) => Number(i.overtimeHours.toFixed(2))),
      missing: sliced.map((i) => Number(i.missingHours.toFixed(2)))
    };
  }

  function destroyChart() {
    if (state.chartInstance) {
      state.chartInstance.destroy();
      state.chartInstance = null;
    }
  }

  function renderFallbackBarChart(canvas, labels, overtimeData, weekendData, missingData) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(280, Math.floor(rect.width));
    const height = Math.max(220, Math.floor(rect.height));
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const pad = { top: 20, right: 12, bottom: 34, left: 36 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const maxVal = Math.max(2, ...overtimeData, ...weekendData, ...missingData);
    const step = Math.ceil(maxVal / 4);
    const yMax = step * 4;

    ctx.strokeStyle = '#e2e8f0';
    ctx.fillStyle = '#64748b';
    ctx.font = '600 11px sans-serif';

    for (let i = 0; i <= 4; i++) {
      const val = i * step;
      const y = pad.top + plotH - (val / yMax) * plotH;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(width - pad.right, y);
      ctx.stroke();
      ctx.fillText(val + 's', 4, y + 4);
    }

    const groupW = plotW / Math.max(1, labels.length);
    const barW = Math.min(12, Math.max(4, groupW * 0.24));

    labels.forEach((lbl, idx) => {
      const cx = pad.left + idx * groupW + groupW / 2;
      const h1 = (overtimeData[idx] / yMax) * plotH;
      const h2 = (weekendData[idx] / yMax) * plotH;
      const h3 = (missingData[idx] / yMax) * plotH;

      ctx.fillStyle = '#4f46e5';
      ctx.fillRect(cx - barW * 1.5 - 1, pad.top + plotH - h1, barW, h1);

      ctx.fillStyle = '#059669';
      ctx.fillRect(cx - barW * 0.5, pad.top + plotH - h2, barW, h2);

      ctx.fillStyle = '#dc2626';
      ctx.fillRect(cx + barW * 0.5 + 1, pad.top + plotH - h3, barW, h3);

      ctx.fillStyle = '#475569';
      ctx.textAlign = 'center';
      ctx.fillText(lbl, cx, height - 12);
    });
  }

  function renderFallbackDoughnutChart(canvas, values, colors) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(280, Math.floor(rect.width));
    const height = Math.max(220, Math.floor(rect.height));
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const total = values.reduce((a, b) => a + b, 0);
    if (total <= 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = '600 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Bu dönemde fazla mesai veya eksik süre yok', width / 2, height / 2);
      return;
    }

    const cx = width / 2;
    const cy = height / 2;
    const outerR = Math.min(width, height) * 0.38;
    const innerR = outerR * 0.58;
    let startAngle = -Math.PI / 2;

    values.forEach((val, i) => {
      if (val <= 0) return;
      const slice = (val / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, startAngle, startAngle + slice);
      ctx.arc(cx, cy, innerR, startAngle + slice, startAngle, true);
      ctx.closePath();
      ctx.fillStyle = colors[i];
      ctx.fill();
      startAngle += slice;
    });

    ctx.fillStyle = '#0f172a';
    ctx.font = '700 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Mesai+Eksik', cx, cy - 4);
    ctx.font = '800 15px sans-serif';
    ctx.fillText(total.toFixed(1).replace('.', ',') + ' sa', cx, cy + 16);
  }

  function renderChartLegendSummary(totals) {
    const bal = totals.netBalanceMinutes;
    const balPrefix = bal > 0 ? '+' : '';
    const items = [
      { label: 'Toplam Fazla Mesai', val: formatDurationHM(totals.totalOvertimeMinutes), color: '#2563eb' },
      { label: 'H. İçi Fazla Mesai', val: formatDurationHM(totals.totalWeekdayOvertimeMinutes), color: '#4f46e5' },
      { label: 'H. Sonu Mesaisi', val: formatDurationHM(totals.totalWeekendOvertimeMinutes), color: '#059669' },
      { label: 'Eksik Süre', val: formatDurationHM(totals.totalMissingMinutes), color: '#dc2626' }
    ];
    if (totals.count > 0 && bal !== 0) {
      items[0] = {
        label: 'Net Denge',
        val: balPrefix + formatDurationHM(bal),
        color: bal >= 0 ? '#059669' : '#dc2626'
      };
    }

    els['chart-legend-summary'].innerHTML = items
      .map(
        (it) =>
          '<div class="legend-item">' +
            '<span class="legend-dot" style="background:' + it.color + '"></span>' +
            '<div class="legend-text">' +
              '<span>' + it.label + '</span>' +
              '<strong>' + it.val + '</strong>' +
            '</div>' +
          '</div>'
      )
      .join('');
  }

  function renderCharts(periodRecords) {
    const isBar = state.activeChartTab === 'bar';
    els['tab-chart-bar'].classList.toggle('active', isBar);
    els['tab-chart-bar'].setAttribute('aria-selected', String(isBar));
    els['tab-chart-doughnut'].classList.toggle('active', !isBar);
    els['tab-chart-doughnut'].setAttribute('aria-selected', String(!isBar));

    els['bar-granularity-controls'].classList.toggle('hidden', !isBar);
    els['btn-gran-daily'].classList.toggle('active', state.barGranularity === 'daily');
    els['btn-gran-weekly'].classList.toggle('active', state.barGranularity === 'weekly');
    els['btn-gran-monthly'].classList.toggle('active', state.barGranularity === 'monthly');

    const totals = aggregateRecords(periodRecords);
    renderChartLegendSummary(totals);

    if (periodRecords.length === 0) {
      destroyChart();
      els['chart-canvas-wrap'].classList.add('hidden');
      els['chart-empty'].classList.remove('hidden');
      return;
    }

    els['chart-canvas-wrap'].classList.remove('hidden');
    els['chart-empty'].classList.add('hidden');

    const canvas = els['main-chart'];
    const recordsAsc = sortRecordsAsc(periodRecords);

    if (isBar) {
      let series;
      if (state.barGranularity === 'monthly') {
        series = buildMonthlySeries(recordsAsc);
      } else if (state.barGranularity === 'weekly') {
        series = buildWeeklySeries(recordsAsc);
      } else {
        series = buildDailySeries(recordsAsc);
      }

      if (typeof window.Chart === 'undefined') {
        destroyChart();
        renderFallbackBarChart(
          canvas,
          series.labels,
          series.overtime,
          series.weekend,
          series.missing
        );
        return;
      }

      destroyChart();
      state.chartInstance = new window.Chart(canvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels: series.labels,
          datasets: [
            {
              label: 'Hafta İçi Fazla Mesai (saat)',
              data: series.overtime,
              backgroundColor: '#4f46e5',
              borderRadius: 6,
              maxBarThickness: 28
            },
            {
              label: 'Hafta Sonu Mesaisi (saat)',
              data: series.weekend,
              backgroundColor: '#059669',
              borderRadius: 6,
              maxBarThickness: 28
            },
            {
              label: 'Eksik Süre (saat)',
              data: series.missing,
              backgroundColor: '#dc2626',
              borderRadius: 6,
              maxBarThickness: 28
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              position: 'bottom',
              labels: { boxWidth: 12, font: { size: 11, weight: '600' } }
            },
            tooltip: {
              callbacks: {
                label(ctx) {
                  const mins = Math.round(ctx.parsed.y * 60);
                  return (
                    ctx.dataset.label.replace(' (saat)', '') +
                    ': ' +
                    formatDurationHM(mins) +
                    ' (' +
                    formatDecimalHours(mins, true) +
                    ')'
                  );
                }
              }
            }
          },
          scales: {
            x: {
              grid: { display: false },
              ticks: { font: { size: 11 } }
            },
            y: {
              beginAtZero: true,
              ticks: {
                font: { size: 11 },
                callback: (v) => v + 's'
              }
            }
          }
        }
      });
    } else {
      const dValues = [
        Number((totals.totalWeekdayOvertimeMinutes / 60).toFixed(2)),
        Number((totals.totalWeekendOvertimeMinutes / 60).toFixed(2)),
        Number((totals.totalMissingMinutes / 60).toFixed(2))
      ];
      const dColors = ['#4f46e5', '#059669', '#dc2626'];
      const dLabels = [
        'Hafta İçi Fazla Mesai',
        'Hafta Sonu Mesaisi',
        'Eksik Süre'
      ];

      if (typeof window.Chart === 'undefined') {
        destroyChart();
        renderFallbackDoughnutChart(canvas, dValues, dColors);
        return;
      }

      destroyChart();
      state.chartInstance = new window.Chart(canvas.getContext('2d'), {
        type: 'doughnut',
        data: {
          labels: dLabels,
          datasets: [
            {
              data: dValues,
              backgroundColor: dColors,
              borderColor: '#ffffff',
              borderWidth: 2,
              hoverOffset: 6
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '60%',
          plugins: {
            legend: {
              position: 'bottom',
              labels: { boxWidth: 12, font: { size: 11, weight: '600' } }
            },
            tooltip: {
              callbacks: {
                label(ctx) {
                  const mins = Math.round(ctx.parsed * 60);
                  return (
                    ctx.label +
                    ': ' +
                    formatDurationHM(mins) +
                    ' (' +
                    formatDecimalHours(mins, true) +
                    ')'
                  );
                }
              }
            }
          }
        }
      });
    }
  }

  /* =========================================================
     YILLIK İZİN TAKİBİ YÖNETİMİ
     ========================================================= */

  function getActiveLeaveYear() {
    if (state.periodMode === 'all') {
      const startVal = els['leave-start-date'] && els['leave-start-date'].value;
      if (startVal && /^\d{4}/.test(startVal)) return Number(startVal.slice(0, 4));
      return state.selectedYear;
    }
    return state.selectedYear;
  }

  function getCurrentLeaveSummary() {
    return calculateLeaveSummary(
      state.leaveQuotas,
      state.leaveRecords,
      state.periodMode,
      state.selectedYear,
      state.selectedMonthNum
    );
  }

  function readLeaveFormValues() {
    return {
      startDate: els['leave-start-date'].value,
      endDate: els['leave-end-date'].value || els['leave-start-date'].value,
      excludeWeekends: els['leave-exclude-weekends'].checked,
      isHalfDay:
        els['leave-start-date'].value ===
          (els['leave-end-date'].value || els['leave-start-date'].value) &&
        els['leave-half-day'].checked,
      note: els['leave-note'].value.trim()
    };
  }

  function syncLeaveHalfDayVisibility() {
    const start = els['leave-start-date'].value;
    const end = els['leave-end-date'].value || start;
    const isSingle = Boolean(start && start === end);
    els['leave-half-day-row'].classList.toggle('hidden', !isSingle);
    if (!isSingle) {
      els['leave-half-day'].checked = false;
    }
  }

  function updateLeaveLivePreview() {
    syncLeaveHalfDayVisibility();
    const values = readLeaveFormValues();
    const calc = calculateLeaveEntry(values);
    const errBox = els['leave-error'];
    const afterBox = els['leave-preview-after-box'];
    afterBox.classList.remove('is-danger', 'is-success');

    if (!calc.valid) {
      errBox.textContent = calc.error;
      errBox.classList.remove('hidden');
      els['leave-preview-detail'].textContent = 'Geçersiz aralık';
      els['leave-preview-days'].textContent = '--';
      els['leave-preview-range'].textContent = '';
      els['leave-preview-after'].textContent = '--';
      els['leave-preview-after-sub'].textContent = '';
      return calc;
    }

    errBox.classList.add('hidden');
    els['leave-preview-days'].textContent = formatLeaveDays(calc.daysCount);
    if (calc.startDate === calc.endDate) {
      els['leave-preview-range'].textContent =
        formatDateTR(calc.startDate) + ' • ' + getDayNameTR(calc.startDate);
    } else {
      els['leave-preview-range'].textContent =
        formatDateTR(calc.startDate) + ' – ' + formatDateTR(calc.endDate);
    }
    els['leave-preview-detail'].textContent =
      calc.weekendDaysSkipped > 0
        ? calc.weekendDaysSkipped + ' hafta sonu hariç tutuldu'
        : calc.isHalfDay
          ? 'Yarım gün (0,5)'
          : calc.effectiveDates.length + ' gün';

    // Kalan bakiye simülasyonu (düzenlenen kaydın eski gününü hariç tutarak)
    const targetYear = Number(calc.startDate.slice(0, 4));
    const recordsWithoutEditing = state.editingLeaveId
      ? state.leaveRecords.filter((r) => r.id !== state.editingLeaveId)
      : state.leaveRecords;
    const yearSummary = calculateLeaveSummary(
      state.leaveQuotas,
      recordsWithoutEditing,
      'year',
      targetYear,
      1
    );
    const deductedInTargetYear =
      (calc.daysByYear && calc.daysByYear[String(targetYear)]) || calc.daysCount;
    const afterRemaining =
      Math.round((yearSummary.remaining - deductedInTargetYear) * 2) / 2;

    els['leave-preview-after'].textContent = formatLeaveDays(afterRemaining);
    els['leave-preview-after-sub'].textContent = targetYear + ' yılı kalan bakiye';
    afterBox.classList.add(afterRemaining < 0 ? 'is-danger' : 'is-success');
    return calc;
  }

  function resetLeaveForm(keepDates) {
    state.editingLeaveId = null;
    els['editing-leave-id'].value = '';
    els['leave-edit-banner'].classList.add('hidden');
    els['btn-leave-submit'].textContent = 'İzin Kullanımı Ekle';
    els['btn-leave-cancel-bottom'].classList.add('hidden');

    if (!keepDates) {
      const today = getTodayISO();
      els['leave-start-date'].value = today;
      els['leave-end-date'].value = today;
    }
    els['leave-exclude-weekends'].checked = true;
    els['leave-half-day'].checked = false;
    els['leave-note'].value = '';
    updateLeaveLivePreview();
  }

  function startEditLeave(id) {
    const rec = state.leaveRecords.find((r) => r.id === id);
    if (!rec) return;

    state.editingLeaveId = rec.id;
    els['editing-leave-id'].value = rec.id;
    els['leave-edit-banner'].classList.remove('hidden');
    els['btn-leave-submit'].textContent = 'İzin Kaydını Güncelle';
    els['btn-leave-cancel-bottom'].classList.remove('hidden');

    els['leave-start-date'].value = rec.startDate;
    els['leave-end-date'].value = rec.endDate;
    els['leave-exclude-weekends'].checked = rec.excludeWeekends !== false;
    els['leave-half-day'].checked = Boolean(rec.isHalfDay);
    els['leave-note'].value = rec.note || '';

    updateLeaveLivePreview();
    els['leave-form'].scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function handleLeaveFormSubmit(e) {
    e.preventDefault();
    const values = readLeaveFormValues();
    const calc = updateLeaveLivePreview();
    if (!calc.valid) {
      showToast(calc.error);
      return;
    }

    const now = Date.now();
    const entry = {
      id: state.editingLeaveId || generateId(),
      note: values.note,
      updatedAt: now,
      ...calc
    };

    if (state.editingLeaveId) {
      const idx = state.leaveRecords.findIndex((r) => r.id === state.editingLeaveId);
      if (idx !== -1) {
        entry.createdAt = state.leaveRecords[idx].createdAt || now;
        state.leaveRecords[idx] = entry;
      }
      showToast('İzin kaydı güncellendi.');
    } else {
      entry.createdAt = now;
      state.leaveRecords.push(entry);
      showToast(formatLeaveDays(entry.daysCount) + ' izin düşüldü.');
    }

    const leaveYear = Number(values.startDate.slice(0, 4));
    if (state.periodMode !== 'all' && leaveYear !== state.selectedYear) {
      state.selectedYear = leaveYear;
    }

    saveLeaveRecords();
    resetLeaveForm(true);
    renderAll();
  }

  function handleSaveLeaveQuota() {
    const activeYear = getActiveLeaveYear();
    const rawVal = els['input-leave-quota'].value.trim().replace(',', '.');
    if (rawVal === '') {
      delete state.leaveQuotas[String(activeYear)];
      saveLeaveQuotas();
      renderAll();
      showToast(activeYear + ' yılı izin hakkı sıfırlandı.');
      return;
    }
    const num = Number(rawVal);
    if (!Number.isFinite(num) || num < 0 || num > 365) {
      showToast('Lütfen 0 ile 365 arasında geçerli bir gün sayısı girin.');
      return;
    }
    state.leaveQuotas[String(activeYear)] = Math.round(num * 2) / 2;
    saveLeaveQuotas();
    renderAll();
    showToast(
      activeYear + ' yılı toplam izin hakkı ' + formatLeaveDays(state.leaveQuotas[String(activeYear)]) + ' olarak kaydedildi.'
    );
  }

  function renderLeaveSection() {
    const summary = getCurrentLeaveSummary();
    const activeYear = getActiveLeaveYear();

    // Üst özet şeridi
    els['top-leave-title'].textContent = '🌴 ' + summary.scopeLabel + ' Yıllık İzin Durumu';
    els['top-leave-sub'].textContent =
      'Toplam: ' + formatLeaveDays(summary.quota) + ' • Kullanılan: ' + formatLeaveDays(summary.used);

    const remEl = els['top-leave-remaining'];
    remEl.classList.remove('is-low', 'is-over');
    if (summary.remaining < 0) {
      remEl.textContent = formatLeaveDays(Math.abs(summary.remaining)) + ' aşıldı';
      remEl.classList.add('is-over');
    } else {
      remEl.textContent = formatLeaveDays(summary.remaining) + ' kaldı';
      if (summary.quota > 0 && summary.remaining <= 2) {
        remEl.classList.add('is-low');
      }
    }

    const pct =
      summary.quota > 0
        ? Math.min(100, Math.max(0, (summary.used / summary.quota) * 100))
        : summary.used > 0
          ? 100
          : 0;
    els['top-leave-progress'].style.width = pct.toFixed(1) + '%';
    els['top-leave-progress'].classList.toggle('is-over', summary.remaining < 0);

    // İzin bölümü kota ve 3 kutu
    els['label-leave-quota'].textContent = activeYear + ' Yılı Toplam İzin Hakkım (Gün)';
    const currentYearQuota = state.leaveQuotas[String(activeYear)];
    els['input-leave-quota'].value =
      currentYearQuota !== undefined ? String(currentYearQuota) : '';

    els['leave-period-desc'].textContent =
      state.periodMode === 'all'
        ? 'Tüm yıllara ait toplam izin hakları ve kullanımlar'
        : activeYear + ' yılı izin hakkınız ve kullandığınız izin tarihleri';

    els['leave-stat-quota'].textContent = formatLeaveDays(summary.quota);
    els['leave-stat-used'].textContent = formatLeaveDays(summary.used);
    if (state.periodMode === 'month' && summary.monthUsed > 0) {
      els['leave-stat-month-used'].textContent =
        state.selectedMonthNum + '. ay: ' + formatLeaveDays(summary.monthUsed);
      els['leave-stat-month-used'].classList.remove('hidden');
    } else {
      els['leave-stat-month-used'].classList.add('hidden');
    }
    els['leave-stat-remaining'].textContent = formatLeaveDays(summary.remaining);
    els['leave-stat-remaining-box'].classList.toggle('is-over', summary.remaining < 0);

    // İzin listesi
    const sorted = summary.records.slice().sort((a, b) => {
      if (a.startDate !== b.startDate) return b.startDate.localeCompare(a.startDate);
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    els['leave-count'].textContent = String(sorted.length);

    if (sorted.length === 0) {
      els['leave-list'].innerHTML =
        '<div class="empty-records">' +
        '<strong>Henüz izin kaydı yok</strong><br>' +
        '<small>' + escapeHTML(summary.scopeLabel) + ' için kullandığınız izin tarihlerini yukarıdan ekleyebilirsiniz.</small>' +
        '</div>';
    } else {
      els['leave-list'].innerHTML = sorted
        .map((rec) => {
          const isSingle = rec.startDate === rec.endDate;
          const dateTitle = isSingle
            ? formatDateTR(rec.startDate) + ' • ' + getDayNameTR(rec.startDate)
            : formatDateTR(rec.startDate) + ' – ' + formatDateTR(rec.endDate);
          const subText = rec.isHalfDay
            ? 'Yarım gün izin'
            : rec.weekendDaysSkipped > 0
              ? rec.weekendDaysSkipped + ' hafta sonu hariç tutuldu'
              : isSingle
                ? 'Tam gün izin'
                : rec.effectiveDates.length + ' gün';
          const noteHtml = rec.note
            ? '<div class="record-note">📝 ' + escapeHTML(rec.note) + '</div>'
            : '';

          return (
            '<article class="leave-item" data-id="' + escapeHTML(rec.id) + '">' +
              '<div class="leave-item-top">' +
                '<div>' +
                  '<div class="leave-item-dates">' + escapeHTML(dateTitle) + '</div>' +
                  '<div class="leave-item-sub">' + escapeHTML(subText) + '</div>' +
                '</div>' +
                '<span class="leave-days-badge">−' + escapeHTML(formatLeaveDays(rec.daysCount)) + '</span>' +
              '</div>' +
              noteHtml +
              '<div class="record-actions">' +
                '<button type="button" class="btn btn-outline btn-sm btn-edit-leave" data-id="' + escapeHTML(rec.id) + '">✏️ Düzenle</button>' +
                '<button type="button" class="btn btn-danger-outline btn-sm btn-delete-leave" data-id="' + escapeHTML(rec.id) + '">🗑️ Sil</button>' +
              '</div>' +
            '</article>'
          );
        })
        .join('');
    }

    updateLeaveLivePreview();
  }

  /* =========================================================
     PDF RAPORU, CSV VE JSON YEDEKLEME
     ========================================================= */

  function buildPrintReportHTML(periodRecords) {
    const asc = sortRecordsAsc(periodRecords);
    const totals = aggregateRecords(asc);
    const periodLabel = getPeriodLabel(
      state.periodMode,
      state.selectedYear,
      state.selectedMonthNum
    );
    const nowStr = new Date().toLocaleString('tr-TR');

    const rowsHtml =
      asc.length === 0
        ? '<tr><td colspan="9" style="text-align:center;padding:16px;">Seçili dönemde kayıt bulunmamaktadır.</td></tr>'
        : asc
            .map((r) => {
              let earlyDesc = '—';
              if (r.hasEarlyLeave) {
                earlyDesc =
                  r.returnStatus === 'no-return'
                    ? r.earlyOutTime + ' (Dönüş Yok)'
                    : r.earlyOutTime + '–' + r.returnTime + ' (Döndü)';
              }
              return (
                '<tr>' +
                  '<td>' + escapeHTML(formatDateTR(r.date)) + '</td>' +
                  '<td>' + escapeHTML(r.dayName) + (r.isWeekend ? ' (H.Sonu)' : '') + '</td>' +
                  '<td>' + escapeHTML(r.entryTime + ' – ' + r.effectiveExitTime) + '</td>' +
                  '<td>' + escapeHTML(earlyDesc) + '</td>' +
                  '<td class="pdf-text-right">' + r.lunchDeductedMinutes + ' dk</td>' +
                  '<td class="pdf-text-right pdf-text-indigo">' + (r.weekdayOvertimeMinutes > 0 ? formatDurationHM(r.weekdayOvertimeMinutes) : '—') + '</td>' +
                  '<td class="pdf-text-right pdf-text-success">' + (r.weekendOvertimeMinutes > 0 ? formatDurationHM(r.weekendOvertimeMinutes) : '—') + '</td>' +
                  '<td class="pdf-text-right pdf-text-danger">' + (r.missingMinutes > 0 ? formatDurationHM(r.missingMinutes) : '—') + '</td>' +
                  '<td>' + escapeHTML(r.note || '—') + '</td>' +
                '</tr>'
              );
            })
            .join('');

    const bal = totals.netBalanceMinutes;
    const balPrefix = bal > 0 ? '+' : '';
    const leaveSummary = getCurrentLeaveSummary();
    const leaveAsc = leaveSummary.records
      .slice()
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
    const leaveRowsHtml =
      leaveAsc.length === 0
        ? '<tr><td colspan="4" style="text-align:center;padding:10px;">İzin kaydı bulunmamaktadır.</td></tr>'
        : leaveAsc
            .map((lr) => {
              const rangeText =
                lr.startDate === lr.endDate
                  ? formatDateTR(lr.startDate) + ' (' + getDayNameTR(lr.startDate) + ')'
                  : formatDateTR(lr.startDate) + ' – ' + formatDateTR(lr.endDate);
              const detailText = lr.isHalfDay
                ? 'Yarım gün'
                : lr.weekendDaysSkipped > 0
                  ? lr.weekendDaysSkipped + ' hafta sonu hariç'
                  : 'Tam gün';
              return (
                '<tr>' +
                  '<td>' + escapeHTML(rangeText) + '</td>' +
                  '<td>' + escapeHTML(detailText) + '</td>' +
                  '<td class="pdf-text-right"><strong>' + escapeHTML(formatLeaveDays(lr.daysCount)) + '</strong></td>' +
                  '<td>' + escapeHTML(lr.note || '—') + '</td>' +
                '</tr>'
              );
            })
            .join('');

    return (
      '<div class="pdf-header">' +
        '<div>' +
          '<h1>Mesai ve Erken Çıkış Takip Raporu</h1>' +
          '<p>Dönem: <strong>' + escapeHTML(periodLabel) + '</strong> • Toplam Kayıt: <strong>' + totals.count + ' gün</strong></p>' +
        '</div>' +
        '<div class="pdf-meta">' +
          '<div>Rapor Tarihi: ' + escapeHTML(nowStr) + '</div>' +
          '<div>Standart Vardiya: 08:00–18:00 (Mola 12:30–13:30)</div>' +
        '</div>' +
      '</div>' +
      '<div class="pdf-summary-grid">' +
        '<div class="pdf-stat">' +
          '<span class="pdf-stat-label">Toplam Fazla Mesai</span>' +
          '<span class="pdf-stat-val">' + formatDurationHM(totals.totalOvertimeMinutes) + '</span>' +
          '<span class="pdf-stat-dec">' + formatDecimalHours(totals.totalOvertimeMinutes) + '</span>' +
        '</div>' +
        '<div class="pdf-stat missing">' +
          '<span class="pdf-stat-label">Toplam Eksik Süre</span>' +
          '<span class="pdf-stat-val">' + formatDurationHM(totals.totalMissingMinutes) + '</span>' +
          '<span class="pdf-stat-dec">' + formatDecimalHours(totals.totalMissingMinutes) + '</span>' +
        '</div>' +
        '<div class="pdf-stat">' +
          '<span class="pdf-stat-label">Hafta İçi Fazla Mesai</span>' +
          '<span class="pdf-stat-val">' + formatDurationHM(totals.totalWeekdayOvertimeMinutes) + '</span>' +
          '<span class="pdf-stat-dec">' + formatDecimalHours(totals.totalWeekdayOvertimeMinutes) + '</span>' +
        '</div>' +
        '<div class="pdf-stat weekend">' +
          '<span class="pdf-stat-label">Hafta Sonu Mesaisi (1:1)</span>' +
          '<span class="pdf-stat-val">' + formatDurationHM(totals.totalWeekendOvertimeMinutes) + '</span>' +
          '<span class="pdf-stat-dec">' + formatDecimalHours(totals.totalWeekendOvertimeMinutes) + '</span>' +
        '</div>' +
      '</div>' +
      '<div class="pdf-balance-note">' +
        '<span><strong>Net Mesai Dengesi</strong> (Toplam Fazla Mesai − Eksik Süre):</span>' +
        '<strong>' + balPrefix + formatDurationHM(bal) + ' (' + balPrefix + formatDecimalHours(bal) + ')</strong>' +
      '</div>' +
      '<table class="pdf-table">' +
        '<thead>' +
          '<tr>' +
            '<th>Tarih</th>' +
            '<th>Gün</th>' +
            '<th>Giriş–Çıkış</th>' +
            '<th>Erken / Ara Çıkış</th>' +
            '<th class="pdf-text-right">Mola</th>' +
            '<th class="pdf-text-right">H.İçi Mesai</th>' +
            '<th class="pdf-text-right">H.Sonu Mesai</th>' +
            '<th class="pdf-text-right">Eksik Süre</th>' +
            '<th>Açıklama</th>' +
          '</tr>' +
        '</thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
        '<tfoot>' +
          '<tr>' +
            '<td colspan="4">GENEL TOPLAM (' + totals.count + ' kayıt)</td>' +
            '<td class="pdf-text-right">' + totals.totalLunchDeductedMinutes + ' dk</td>' +
            '<td class="pdf-text-right">' + formatDurationHM(totals.totalWeekdayOvertimeMinutes) + '</td>' +
            '<td class="pdf-text-right">' + formatDurationHM(totals.totalWeekendOvertimeMinutes) + '</td>' +
            '<td class="pdf-text-right">' + formatDurationHM(totals.totalMissingMinutes) + '</td>' +
            '<td></td>' +
          '</tr>' +
        '</tfoot>' +
      '</table>' +
      '<div class="pdf-section-title">Yıllık İzin Özeti (' + escapeHTML(leaveSummary.scopeLabel) + ')</div>' +
      '<div class="pdf-leave-summary">' +
        '<div class="pdf-stat"><span class="pdf-stat-label">Toplam İzin Hakkı</span><span class="pdf-stat-val">' + escapeHTML(formatLeaveDays(leaveSummary.quota)) + '</span></div>' +
        '<div class="pdf-stat"><span class="pdf-stat-label">Kullanılan İzin</span><span class="pdf-stat-val">' + escapeHTML(formatLeaveDays(leaveSummary.used)) + '</span></div>' +
        '<div class="pdf-stat weekend"><span class="pdf-stat-label">Kalan İzin</span><span class="pdf-stat-val">' + escapeHTML(formatLeaveDays(leaveSummary.remaining)) + '</span></div>' +
      '</div>' +
      '<table class="pdf-table">' +
        '<thead><tr><th>İzin Tarihi / Aralığı</th><th>Detay</th><th class="pdf-text-right">Kullanılan</th><th>Açıklama</th></tr></thead>' +
        '<tbody>' + leaveRowsHtml + '</tbody>' +
      '</table>' +
      '<div class="pdf-footer">Bu rapor Mesai ve Erken Çıkış Takip uygulaması tarafından yerel tarayıcı verilerinden oluşturulmuştur.</div>'
    );
  }

  function exportPDF() {
    const periodRecords = getPeriodRecords();
    els['print-report'].innerHTML = buildPrintReportHTML(periodRecords);
    showToast('Yazdırma ekranından "PDF olarak kaydet"i seçebilirsiniz.');
    setTimeout(() => {
      window.print();
    }, 120);
  }

  function downloadBlob(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function exportCSV() {
    const periodRecords = sortRecordsAsc(getPeriodRecords());
    if (periodRecords.length === 0) {
      showToast('Dışa aktarılacak kayıt bulunmuyor.');
      return;
    }
    const headers = [
      'Tarih', 'Gün', 'Tür', 'Giriş', 'Çıkış', 'Erken Çıkış', 'Dönüş Durumu',
      'Erken Çıkış Saati', 'Dönüş Saati', 'Mola Kesintisi (dk)',
      'Hafta İçi Fazla Mesai (dk)', 'Hafta İçi Fazla Mesai (Saat:Dk)',
      'Hafta Sonu Mesaisi (dk)', 'Hafta Sonu Mesaisi (Saat:Dk)',
      'Eksik Süre (dk)', 'Eksik Süre (Saat:Dk)', 'Açıklama'
    ];
    const rows = periodRecords.map((r) => [
      formatDateTR(r.date),
      r.dayName,
      r.isWeekend ? 'Hafta Sonu' : 'Hafta İçi',
      r.entryTime,
      r.effectiveExitTime,
      r.hasEarlyLeave ? 'Evet' : 'Hayır',
      r.hasEarlyLeave ? (r.returnStatus === 'no-return' ? 'Dönüş Yok' : 'Döndü') : '-',
      r.earlyOutTime || '-',
      r.returnTime || '-',
      r.lunchDeductedMinutes,
      r.weekdayOvertimeMinutes,
      formatDurationHM(r.weekdayOvertimeMinutes),
      r.weekendOvertimeMinutes,
      formatDurationHM(r.weekendOvertimeMinutes),
      r.missingMinutes,
      formatDurationHM(r.missingMinutes),
      r.note || ''
    ]);
    const csvEscape = (v) => '"' + String(v).replace(/"/g, '""') + '"';
    const csv =
      '\uFEFF' +
      [headers, ...rows].map((row) => row.map(csvEscape).join(';')).join('\r\n');
    let suffix = 'tum-zamanlar';
    if (state.periodMode === 'year') {
      suffix = String(state.selectedYear);
    } else if (state.periodMode === 'month') {
      suffix = state.selectedYear + '-' + pad2(state.selectedMonthNum);
    }
    downloadBlob('mesai-raporu-' + suffix + '.csv', csv, 'text/csv;charset=utf-8;');
    showToast('CSV dosyası indirildi.');
  }

  function exportJSON() {
    const payload = {
      app: 'mesai-takip',
      version: 2,
      exportedAt: new Date().toISOString(),
      records: state.records,
      leaveQuotas: state.leaveQuotas,
      leaveRecords: state.leaveRecords
    };
    downloadBlob(
      'mesai-takip-yedek-' + getTodayISO() + '.json',
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    showToast('JSON yedeği indirildi.');
  }

  function handleImportJSON(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const rawList = Array.isArray(parsed) ? parsed : parsed.records;
        if (!Array.isArray(rawList)) {
          showToast('Geçersiz yedek dosyası formatı.');
          return;
        }
        const restored = rawList.map(recalculateStoredRecord).filter(Boolean);
        if (restored.length === 0 && rawList.length > 0) {
          showToast('Yedek içindeki kayıtlar okunamadı.');
          return;
        }
        state.records = restored;
        saveRecords();

        if (parsed && !Array.isArray(parsed)) {
          if (parsed.leaveQuotas && typeof parsed.leaveQuotas === 'object') {
            const cleanQuotas = {};
            for (const k of Object.keys(parsed.leaveQuotas)) {
              if (/^\d{4}$/.test(k)) {
                const v = Number(parsed.leaveQuotas[k]);
                if (Number.isFinite(v) && v >= 0) cleanQuotas[k] = Math.round(v * 2) / 2;
              }
            }
            state.leaveQuotas = cleanQuotas;
            saveLeaveQuotas();
          }
          if (Array.isArray(parsed.leaveRecords)) {
            state.leaveRecords = parsed.leaveRecords
              .map(recalculateStoredLeave)
              .filter(Boolean);
            saveLeaveRecords();
          }
        }

        renderAll();
        closeBackupModal();
        showToast(
          restored.length +
            ' mesai ve ' +
            state.leaveRecords.length +
            ' izin kaydı geri yüklendi.'
        );
      } catch (_) {
        showToast('JSON dosyası okunurken hata oluştu.');
      }
    };
    reader.readAsText(file);
  }

  /* =========================================================
     MODALLAR VE OLAY DİNLEYİCİLERİ
     ========================================================= */

  function openConfirmModal(title, message, onConfirm) {
    els['confirm-modal-title'].textContent = title;
    els['confirm-modal-message'].textContent = message;
    state.pendingConfirmAction = onConfirm;
    els['confirm-modal'].classList.remove('hidden');
  }

  function closeConfirmModal() {
    state.pendingConfirmAction = null;
    els['confirm-modal'].classList.add('hidden');
  }

  function openBackupModal() {
    els['backup-modal'].classList.remove('hidden');
  }

  function closeBackupModal() {
    els['backup-modal'].classList.add('hidden');
  }

  function shiftPeriod(delta) {
    if (state.periodMode === 'year') {
      state.selectedYear += delta;
    } else if (state.periodMode === 'month') {
      const d = new Date(state.selectedYear, state.selectedMonthNum - 1 + delta, 1);
      state.selectedYear = d.getFullYear();
      state.selectedMonthNum = d.getMonth() + 1;
    }
    renderAll();
  }

  function renderAll() {
    renderPeriodControls();
    const periodRecords = getPeriodRecords();
    renderKPIs(periodRecords);
    renderCharts(periodRecords);
    renderRecordsList(periodRecords);
    renderLeaveSection();
  }

  function bindEvents() {
    // Dönem kontrolleri
    els['btn-prev-period'].addEventListener('click', () => shiftPeriod(-1));
    els['btn-next-period'].addEventListener('click', () => shiftPeriod(1));
    els['select-year'].addEventListener('change', (e) => {
      state.selectedYear = Number(e.target.value);
      renderAll();
    });
    els['select-month'].addEventListener('change', (e) => {
      state.selectedMonthNum = Number(e.target.value);
      state.periodMode = 'month';
      renderAll();
    });
    els['btn-mode-month'].addEventListener('click', () => {
      state.periodMode = 'month';
      if (state.barGranularity === 'monthly') state.barGranularity = 'daily';
      renderAll();
    });
    els['btn-mode-year'].addEventListener('click', () => {
      state.periodMode = 'year';
      state.barGranularity = 'monthly';
      renderAll();
    });
    els['btn-mode-all'].addEventListener('click', () => {
      state.periodMode = 'all';
      state.barGranularity = 'monthly';
      renderAll();
    });

    // Form girişleri & canlı hesaplama
    const liveInputs = [
      'input-date', 'input-entry-time', 'input-exit-time',
      'input-has-early-leave', 'input-early-out-time', 'input-return-time'
    ];
    for (const id of liveInputs) {
      els[id].addEventListener('input', updateLivePreview);
      els[id].addEventListener('change', updateLivePreview);
    }

    els['btn-status-returned'].addEventListener('click', () => {
      state.returnStatus = 'returned';
      updateLivePreview();
    });
    els['btn-status-no-return'].addEventListener('click', () => {
      state.returnStatus = 'no-return';
      updateLivePreview();
    });

    els['btn-fill-standard'].addEventListener('click', () => {
      els['input-entry-time'].value = '08:00';
      els['input-exit-time'].value = '18:00';
      els['input-has-early-leave'].checked = false;
      state.returnStatus = 'returned';
      updateLivePreview();
    });

    document.querySelectorAll('.chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        els['input-note'].value = btn.dataset.note || '';
      });
    });

    els['entry-form'].addEventListener('submit', handleFormSubmit);
    els['btn-cancel-edit'].addEventListener('click', () => resetForm(false));
    els['btn-cancel-edit-bottom'].addEventListener('click', () => resetForm(false));

    // Grafik sekmeleri ve dokunmatik kaydırma
    els['tab-chart-bar'].addEventListener('click', () => {
      state.activeChartTab = 'bar';
      renderCharts(getPeriodRecords());
    });
    els['tab-chart-doughnut'].addEventListener('click', () => {
      state.activeChartTab = 'doughnut';
      renderCharts(getPeriodRecords());
    });
    els['btn-gran-daily'].addEventListener('click', () => {
      state.barGranularity = 'daily';
      renderCharts(getPeriodRecords());
    });
    els['btn-gran-weekly'].addEventListener('click', () => {
      state.barGranularity = 'weekly';
      renderCharts(getPeriodRecords());
    });
    els['btn-gran-monthly'].addEventListener('click', () => {
      state.barGranularity = 'monthly';
      renderCharts(getPeriodRecords());
    });

    let touchStartX = 0;
    els['chart-stage'].addEventListener(
      'touchstart',
      (e) => {
        touchStartX = e.changedTouches[0].clientX;
      },
      { passive: true }
    );
    els['chart-stage'].addEventListener(
      'touchend',
      (e) => {
        const dx = e.changedTouches[0].clientX - touchStartX;
        if (Math.abs(dx) > 45) {
          state.activeChartTab = state.activeChartTab === 'bar' ? 'doughnut' : 'bar';
          renderCharts(getPeriodRecords());
        }
      },
      { passive: true }
    );

    // Liste filtreleme ve düzenle/sil
    document.querySelectorAll('.filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        state.listFilter = chip.dataset.filter || 'all';
        renderRecordsList(getPeriodRecords());
      });
    });

    els['input-search'].addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderRecordsList(getPeriodRecords());
    });

    els['records-list'].addEventListener('click', (e) => {
      const editBtn = e.target.closest('.btn-edit-record');
      if (editBtn) {
        startEditRecord(editBtn.dataset.id);
        return;
      }
      const delBtn = e.target.closest('.btn-delete-record');
      if (delBtn) {
        const id = delBtn.dataset.id;
        const rec = state.records.find((r) => r.id === id);
        if (!rec) return;
        openConfirmModal(
          'Kaydı Sil',
          formatDateTR(rec.date) + ' (' + rec.dayName + ') tarihli kaydı silmek istediğinize emin misiniz?',
          () => {
            state.records = state.records.filter((r) => r.id !== id);
            if (state.editingId === id) resetForm(false);
            saveRecords();
            renderAll();
            showToast('Kayıt silindi.');
          }
        );
      }
    });

    // PDF ve Yedekleme Modalı
    els['btn-pdf-export'].addEventListener('click', exportPDF);
    els['btn-backup-open'].addEventListener('click', openBackupModal);
    els['btn-backup-close'].addEventListener('click', closeBackupModal);
    els['backup-modal'].addEventListener('click', (e) => {
      if (e.target === els['backup-modal']) closeBackupModal();
    });

    els['btn-export-csv'].addEventListener('click', exportCSV);
    els['btn-export-json'].addEventListener('click', exportJSON);
    els['input-import-json'].addEventListener('change', (e) => {
      handleImportJSON(e.target.files[0]);
      e.target.value = '';
    });

    // Yıllık İzin olayları
    els['btn-save-quota'].addEventListener('click', handleSaveLeaveQuota);
    els['input-leave-quota'].addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleSaveLeaveQuota();
      }
    });

    els['leave-start-date'].addEventListener('change', () => {
      const start = els['leave-start-date'].value;
      const end = els['leave-end-date'].value;
      if (!end || end < start) {
        els['leave-end-date'].value = start;
      }
      updateLeaveLivePreview();
    });
    els['leave-end-date'].addEventListener('change', updateLeaveLivePreview);
    els['leave-exclude-weekends'].addEventListener('change', updateLeaveLivePreview);
    els['leave-half-day'].addEventListener('change', updateLeaveLivePreview);

    document.querySelectorAll('.leave-chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        els['leave-note'].value = btn.dataset.note || '';
      });
    });

    els['leave-form'].addEventListener('submit', handleLeaveFormSubmit);
    els['btn-cancel-leave-edit'].addEventListener('click', () => resetLeaveForm(false));
    els['btn-leave-cancel-bottom'].addEventListener('click', () => resetLeaveForm(false));

    els['leave-list'].addEventListener('click', (e) => {
      const editBtn = e.target.closest('.btn-edit-leave');
      if (editBtn) {
        startEditLeave(editBtn.dataset.id);
        return;
      }
      const delBtn = e.target.closest('.btn-delete-leave');
      if (delBtn) {
        const id = delBtn.dataset.id;
        const rec = state.leaveRecords.find((r) => r.id === id);
        if (!rec) return;
        const label =
          rec.startDate === rec.endDate
            ? formatDateTR(rec.startDate)
            : formatDateTR(rec.startDate) + ' – ' + formatDateTR(rec.endDate);
        openConfirmModal(
          'İzin Kaydını Sil',
          label + ' (' + formatLeaveDays(rec.daysCount) + ') tarihli izin kaydını silmek istediğinize emin misiniz?',
          () => {
            state.leaveRecords = state.leaveRecords.filter((r) => r.id !== id);
            if (state.editingLeaveId === id) resetLeaveForm(false);
            saveLeaveRecords();
            renderAll();
            showToast('İzin kaydı silindi, gün bakiyeye iade edildi.');
          }
        );
      }
    });

    els['btn-clear-all'].addEventListener('click', () => {
      closeBackupModal();
      openConfirmModal(
        'Tüm Kayıtları Sil',
        'Cihazdaki tüm mesai ve yıllık izin kayıtları kalıcı olarak silinecek. Önce JSON yedeği almanız önerilir.',
        () => {
          state.records = [];
          state.leaveRecords = [];
          state.leaveQuotas = {};
          saveRecords();
          saveLeaveRecords();
          saveLeaveQuotas();
          resetForm(false);
          resetLeaveForm(false);
          renderAll();
          showToast('Tüm veriler temizlendi.');
        }
      );
    });

    // Onay Modalı
    els['btn-confirm-cancel'].addEventListener('click', closeConfirmModal);
    els['confirm-modal'].addEventListener('click', (e) => {
      if (e.target === els['confirm-modal']) closeConfirmModal();
    });
    els['btn-confirm-ok'].addEventListener('click', () => {
      const fn = state.pendingConfirmAction;
      closeConfirmModal();
      if (typeof fn === 'function') fn();
    });

    // Çevrimiçi / Çevrimdışı durum göstergesi
    function updateOnlineBadge() {
      const online = navigator.onLine;
      els['offline-badge'].textContent = online
        ? 'Çevrimdışı Hazır • Yerel Kayıt'
        : 'Çevrimdışı Mod • Yerel Kayıt';
    }
    window.addEventListener('online', updateOnlineBadge);
    window.addEventListener('offline', updateOnlineBadge);
    updateOnlineBadge();
  }

  function registerServiceWorker() {
    if (
      'serviceWorker' in navigator &&
      (window.location.protocol === 'https:' || window.location.protocol === 'http:')
    ) {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // SW kaydı başarısız olursa uygulama yerel fallback ile çalışmaya devam eder
      });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    cacheElements();
    state.records = loadRecords();
    state.leaveQuotas = loadLeaveQuotas();
    state.leaveRecords = loadLeaveRecords();
    bindEvents();
    resetForm(false);
    resetLeaveForm(false);
    renderAll();
    registerServiceWorker();
  });
})(typeof window !== 'undefined' ? window : globalThis);
