// =====================================================================
// 10_outsource.js ― 外注費管理（日当制）の画面
// ---------------------------------------------------------------------
// 【目的】外注担当者の日当を「外注担当者 × 作業日」で管理する画面。
//   1日に複数案件を施工しても、外注費は1回だけ登録する（案件へは配分しない）。
//
// 【画面】
//   ① 外注費管理画面（全画面）… 月別の集計と一覧。ヘッダーの「外注費管理」ボタンから開く
//   ② 入力・編集画面（モーダル）… 作業日・担当者・外注費・支払・案件の登録。案件カードからも開く
//
// 【既存コードとの関係】
//   ・案件データは allRecordsCache（05_search.js が読み込み済みのもの）を「読むだけ」。変更しない
//   ・GAS通信は Api（03_api_auth.js）経由。GAS側は 13_外注費管理.js
//   ・案件カード（05_search.js）からは、このファイルの
//       renderCaseOutsourceInfo(案件No) / openOutsourceFromCase(案件No)
//     だけを呼ぶ（このファイルが無くても、カードは typeof で確認して壊れない）
//
// 【表示ルール】
//   ・案件別の外注費は算出・配分しない。案件カードには「外注作業の有無・作業日・担当者」だけを出す
//   ・画面を作るHTMLは、初回に開くときに body へ追加する（index.html にはボタンしか置かない）
// =====================================================================

// ---------------------------------------------------------------------
// 状態（この画面だけで使う）
// ---------------------------------------------------------------------
const OutsourceState = {
  bootstrapped: false,   // 担当者一覧などを読み込み済みか
  workers: [],           // 外注担当者（[{id, name}]）。権限「外注」のユーザー
  month: '',             // 表示中の月（yyyy-MM）
  monthData: null,       // 月別一覧のGAS応答（days／summary）
  filter: { workerId: '', payStatus: '' }, // 一覧の絞り込み（画面上だけで行う）
  linkMap: null,         // 案件No → 外注作業の一覧（案件カード表示用）
  linkMapPromise: null,  // 読み込み中のPromise（二重に読みに行かないため）
  editor: null           // 入力・編集画面の状態（開いている間だけ）
};

// 案件の選択候補に出す最大件数（多すぎると探しにくいため）
const OUTSOURCE_MAX_CANDIDATES = 30;
// 施工枠の番号の上限（GAS側の MAX_WORK_SET_INDEX と同じ）
const OUTSOURCE_MAX_SLOT = 30;

// ---------------------------------------------------------------------
// 小さな共通関数
// ---------------------------------------------------------------------

/** 金額を「¥12,000」の形にする */
function osYen(n) {
  return '¥' + (Number(n) || 0).toLocaleString('ja-JP');
}

/** 今日の日付を yyyy-MM-dd で返す（端末の日付） */
function osToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** yyyy-MM-dd を「12/05(金)」の形にする */
function osShortDate(dateStr) {
  const m = String(dateStr || '').match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (!m) return dateStr || '';
  return `${m[1]}/${m[2]}${getWeekday(dateStr)}`; // getWeekday は 02_utils.js
}

/** 月（yyyy-MM）を n か月ずらす */
function osShiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** 保存1回ごとのリクエストID（再送されても二重登録しないための値。GAS側の形式：英数字・_・-、8〜80文字） */
function osNewRequestId() {
  return 'os-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/** 工事担当者の文字列（カンマ区切り）を名前の配列にする */
function osSplitNames(value) {
  return String(value == null ? '' : value).split(/[,，、]/).map(s => s.trim()).filter(Boolean);
}

/** 案件No から、読み込み済みの案件データ（allRecordsCache）の1件を探す */
function osFindRecord(no) {
  return (allRecordsCache || []).find(r => String(r.No) === String(no)) || null;
}

/** 案件の「使われている施工枠」の一覧を作る（工事内容・担当者・施工日のどれかが入っている枠） */
function osGetUsedSlots(record) {
  const slots = [];
  for (let n = 1; n <= OUTSOURCE_MAX_SLOT; n++) {
    if (!(`工事内容${n}` in record) && !(`施工日${n}開始` in record)) continue;
    const start = record[`施工日${n}開始`] || '';
    const end = record[`施工日${n}終了`] || '';
    const content = String(record[`工事内容${n}`] || '').trim();
    const workers = osSplitNames(record[`工事担当者${n}`]);
    if (!start && !end && !content && workers.length === 0) continue;
    const fee = Number(record[`外注費${n}`]);
    slots.push({ n: n, start: start, end: end, content: content, workers: workers, caseFee: fee > 0 ? fee : 0 });
  }
  return slots;
}

/** SweetAlert2が無い・失敗しても、通知は出せるように、エラー表示を1か所にまとめる */
function osShowError(err, fallback) {
  const message = (err && err.message) ? err.message : (fallback || 'エラーが発生しました。');
  Swal.fire({ icon: 'error', title: 'エラー', text: message, confirmButtonText: 'OK' });
}

/**
 * 外注費管理の画面が開いている間だけ、body に os-open クラスを付ける。
 * 確認ダイアログ（SweetAlert2）を、この画面より前面に出すため（style.css 参照）。
 * 既存の画面のダイアログの重なり順は、変えない。
 */
function osUpdateBodyClass() {
  const open = ['osScreen', 'osEditor'].some(id => {
    const el = document.getElementById(id);
    return el && el.style.display !== 'none';
  });
  document.body.classList.toggle('os-open', open);
}

// ---------------------------------------------------------------------
// 画面の土台（初回だけ body に追加する）
// ---------------------------------------------------------------------
function osEnsureDom() {
  if (document.getElementById('osScreen')) return;

  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <!-- ① 外注費管理画面（全画面） -->
    <div id="osScreen" class="os-screen" style="display:none;">
      <div class="os-screen-inner">
        <div class="os-header">
          <button type="button" class="os-icon-btn" data-os-action="close-screen" aria-label="閉じる">
            <span class="material-symbols-outlined">arrow_back</span>
          </button>
          <div class="os-title"><span class="material-symbols-outlined">payments</span> 外注費管理</div>
          <button type="button" class="btn btn-success os-new-btn" data-os-action="new">
            <span class="material-symbols-outlined">add_circle</span> 登録
          </button>
        </div>

        <div class="os-month-bar">
          <button type="button" class="os-icon-btn" data-os-action="prev-month" aria-label="前の月"><span class="material-symbols-outlined">chevron_left</span></button>
          <input type="month" id="osMonthInput">
          <button type="button" class="os-icon-btn" data-os-action="next-month" aria-label="次の月"><span class="material-symbols-outlined">chevron_right</span></button>
          <button type="button" class="btn os-today-btn" data-os-action="this-month">今月</button>
        </div>

        <div id="osSummary"></div>

        <div class="os-filter-bar">
          <select id="osFilterWorker"><option value="">担当者：すべて</option></select>
          <select id="osFilterPay">
            <option value="">支払：すべて</option>
            <option value="未払い">未払い</option>
            <option value="支払済">支払済</option>
          </select>
        </div>
        <div id="osListInfo" class="os-list-info"></div>
        <div id="osList"></div>
      </div>
    </div>

    <!-- ② 入力・編集画面（モーダル） -->
    <div id="osEditor" class="os-editor-overlay" style="display:none;">
      <div class="os-editor">
        <div class="os-editor-head">
          <h2 id="osEditorTitle">外注費の登録</h2>
          <button type="button" class="os-icon-btn" data-os-action="close-editor" aria-label="閉じる"><span class="material-symbols-outlined">close</span></button>
        </div>
        <div id="osEditorBody" class="os-editor-body"></div>
        <div class="os-editor-foot">
          <button type="button" id="osCancelDayBtn" class="btn os-danger-btn" data-os-action="cancel-day" style="display:none;">
            <span class="material-symbols-outlined">block</span> この作業を取消
          </button>
          <span style="flex:1;"></span>
          <button type="button" class="btn" data-os-action="close-editor" style="background:#e2e8f0;">閉じる</button>
          <button type="button" id="osSaveBtn" class="btn btn-success" data-os-action="save">
            <span class="material-symbols-outlined">save</span> 保存
          </button>
        </div>
      </div>
    </div>`;
  while (wrap.firstChild) document.body.appendChild(wrap.firstChild);

  // クリックは、画面ごとに1か所で受ける（イベント委譲）。ボタンの data-os-action で処理を分ける
  document.getElementById('osScreen').addEventListener('click', osHandleScreenClick);
  document.getElementById('osEditor').addEventListener('click', osHandleEditorClick);

  document.getElementById('osMonthInput').addEventListener('change', (e) => {
    if (e.target.value) osLoadMonth(e.target.value);
  });
  document.getElementById('osFilterWorker').addEventListener('change', (e) => {
    OutsourceState.filter.workerId = e.target.value;
    osRenderList();
  });
  document.getElementById('osFilterPay').addEventListener('change', (e) => {
    OutsourceState.filter.payStatus = e.target.value;
    osRenderList();
  });
}

/** 担当者一覧などを、初回だけ読み込む */
async function osBootstrap() {
  if (OutsourceState.bootstrapped) return;
  const data = await Api.outsourceBootstrap();
  OutsourceState.workers = data.workers || [];
  OutsourceState.bootstrapped = true;

  const sel = document.getElementById('osFilterWorker');
  sel.innerHTML = '<option value="">担当者：すべて</option>' +
    OutsourceState.workers.map(w => `<option value="${escapeAttr(w.id)}">${escapeHtml(w.name)}</option>`).join('');
}

// =====================================================================
// ① 外注費管理画面（月別の集計と一覧）
// =====================================================================

/** 外注費管理画面を開く（ヘッダーのボタンから呼ばれる） */
async function openOutsourceScreen() {
  osEnsureDom();
  document.getElementById('osScreen').style.display = 'block';
  document.body.style.overflow = 'hidden';
  osUpdateBodyClass();
  try {
    await osBootstrap();
    await osLoadMonth(OutsourceState.month || osToday().slice(0, 7));
  } catch (err) {
    osShowError(err, '外注費管理の読み込みに失敗しました。');
  }
}

function osCloseScreen() {
  document.getElementById('osScreen').style.display = 'none';
  document.body.style.overflow = '';
  osUpdateBodyClass();
}

/** 指定した月の一覧・集計を読み込んで表示する */
async function osLoadMonth(month) {
  OutsourceState.month = month;
  document.getElementById('osMonthInput').value = month;
  document.getElementById('osList').innerHTML = '<div class="os-loading">読み込み中...</div>';
  document.getElementById('osSummary').innerHTML = '';
  document.getElementById('osListInfo').textContent = '';
  try {
    const data = await Api.outsourceMonthList(month);
    if (OutsourceState.month !== month) return; // 読み込み中に別の月へ移動していたら、古い結果は捨てる
    OutsourceState.monthData = data;
    osRenderSummary();
    osRenderList();
  } catch (err) {
    document.getElementById('osList').innerHTML = '';
    osShowError(err, '一覧の読み込みに失敗しました。');
  }
}

/** 月の集計（総外注費・内訳・担当者別・支払日別）を表示する */
function osRenderSummary() {
  const s = OutsourceState.monthData.summary;
  const dw = s.dayWage, cw = s.caseWage;

  const workerRows = s.byWorker.map(w => `
    <tr>
      <td>${escapeHtml(w.workerName)}</td>
      <td class="num">${w.dayCount}日</td>
      <td class="num">${w.caseCount}件</td>
      <td class="num">${osYen(w.total)}</td>
      <td class="num os-unpaid">${w.unpaidTotal ? osYen(w.unpaidTotal) : '-'}</td>
    </tr>`).join('');

  const payDateRows = s.byPayDate.map(p => `
    <tr><td>${osShortDate(p.payDate)}</td><td class="num">${p.count}件</td><td class="num">${osYen(p.total)}</td></tr>`).join('');

  const caseRows = cw.items.map(i => `
    <tr>
      <td>${osShortDate(i.date)}</td>
      <td>No.${escapeHtml(i.no)} ${escapeHtml(i.caseName)}（枠${i.slot}）</td>
      <td>${escapeHtml(i.workers)}</td>
      <td class="num">${osYen(i.fee)}</td>
    </tr>`).join('');

  document.getElementById('osSummary').innerHTML = `
    <div class="os-total-card">
      <div class="os-total-label">${escapeHtml(OutsourceState.month.replace('-', '年'))}月の総外注費</div>
      <div class="os-total-value">${osYen(s.grandTotal)}</div>
      <div class="os-total-break">
        <div><span>日当制</span><b>${osYen(dw.total)}</b><small>${dw.dayCount}件（未払い ${osYen(dw.unpaidTotal)}）</small></div>
        <div><span>案件別</span><b>${osYen(cw.total)}</b><small>${cw.itemCount}件</small></div>
      </div>
      ${cw.undatedCount > 0 ? `<div class="os-note">※ 施工日が未入力の案件別外注費が ${cw.undatedCount} 件あり、月の集計に含めていません。</div>` : ''}
    </div>

    <details class="os-details" ${s.byWorker.length ? 'open' : ''}>
      <summary>担当者別（日当制）</summary>
      ${s.byWorker.length ? `
      <div class="os-table-wrap"><table class="os-table">
        <thead><tr><th>担当者</th><th>作業日数</th><th>施工案件</th><th>外注費</th><th>未払い</th></tr></thead>
        <tbody>${workerRows}</tbody>
      </table></div>` : '<div class="os-empty-small">データがありません</div>'}
    </details>

    <details class="os-details">
      <summary>支払日別（日当制・支払済）</summary>
      ${s.byPayDate.length ? `
      <div class="os-table-wrap"><table class="os-table">
        <thead><tr><th>支払日</th><th>件数</th><th>金額</th></tr></thead>
        <tbody>${payDateRows}</tbody>
      </table></div>` : '<div class="os-empty-small">データがありません</div>'}
    </details>

    <details class="os-details">
      <summary>案件別の外注費（既存の「外注費N」）</summary>
      ${cw.items.length ? `
      <div class="os-table-wrap"><table class="os-table">
        <thead><tr><th>施工日</th><th>案件</th><th>担当</th><th>金額</th></tr></thead>
        <tbody>${caseRows}</tbody>
      </table></div>
      <div class="os-note">施工日の終了日の月で集計しています（終了日が空の場合は開始日）。</div>` : '<div class="os-empty-small">データがありません</div>'}
    </details>`;
}

/** 日当制の一覧（絞り込み後）を表示する */
function osRenderList() {
  const data = OutsourceState.monthData;
  if (!data) return;
  const f = OutsourceState.filter;
  const rows = data.days.filter(d =>
    (!f.workerId || d.workerId === f.workerId) && (!f.payStatus || d.payStatus === f.payStatus));

  const subtotal = rows.reduce((sum, d) => sum + d.fee, 0);
  const isFiltered = !!(f.workerId || f.payStatus);
  document.getElementById('osListInfo').textContent =
    `日当制 ${rows.length}件${isFiltered ? '（絞り込み中）' : ''}　合計 ${osYen(subtotal)}`;

  if (rows.length === 0) {
    document.getElementById('osList').innerHTML = '<div class="os-empty">この月の外注作業はありません</div>';
    return;
  }

  document.getElementById('osList').innerHTML = rows.map(d => {
    const paid = d.payStatus === '支払済';
    const caseHtml = d.cases.map(c => `
      <span class="os-case-chip ${c.valid ? '' : 'os-case-invalid'}">No.${escapeHtml(c.no)} ${escapeHtml(c.caseName)}・枠${c.slot}${c.valid ? '' : '（案件無効）'}</span>`).join('');
    return `
    <button type="button" class="os-day-card" data-os-action="edit" data-day-id="${escapeAttr(d.dayId)}">
      <div class="os-day-top">
        <span class="os-day-date">${osShortDate(d.date)}</span>
        <span class="os-day-worker">${escapeHtml(d.workerName)}${d.category ? `<small>（${escapeHtml(d.category)}）</small>` : ''}</span>
        <span class="os-day-fee">${osYen(d.fee)}</span>
      </div>
      <div class="os-day-mid">
        <span class="os-badge ${paid ? 'os-badge-paid' : 'os-badge-unpaid'}">${escapeHtml(d.payStatus)}${paid && d.payDate ? ' ' + osShortDate(d.payDate) : ''}</span>
        ${d.allCasesInvalid ? '<span class="os-badge os-badge-invalid">案件無効</span>' : ''}
      </div>
      <div class="os-day-cases">${caseHtml}</div>
      ${d.note ? `<div class="os-day-note">${escapeHtml(d.note)}</div>` : ''}
    </button>`;
  }).join('');
}

function osHandleScreenClick(e) {
  const btn = e.target.closest('[data-os-action]');
  if (!btn) return;
  const action = btn.dataset.osAction;
  if (action === 'close-screen') osCloseScreen();
  else if (action === 'new') openOutsourceEditor(null);
  else if (action === 'edit') openOutsourceEditor(btn.dataset.dayId);
  else if (action === 'prev-month') osLoadMonth(osShiftMonth(OutsourceState.month, -1));
  else if (action === 'next-month') osLoadMonth(osShiftMonth(OutsourceState.month, 1));
  else if (action === 'this-month') osLoadMonth(osToday().slice(0, 7));
}

// =====================================================================
// ② 入力・編集画面
// =====================================================================

/**
 * 入力・編集画面を開く
 *   dayId … 編集する作業日ID。null なら新規登録
 *   options.presetCaseNo … 案件カードから開いたときの案件No（その案件を最初から追加する）
 */
async function openOutsourceEditor(dayId, options = {}) {
  osEnsureDom();
  try {
    await osBootstrap();

    // 案件データがまだ読み込み中なら待つ（案件の候補・外注費の確認に使うため）
    if (!allRecordsCache && recordsLoadingPromise) await recordsLoadingPromise;

    const editor = {
      dayId: null, updatedAt: '', requestId: osNewRequestId(),
      date: osToday(), workerId: '', category: '', fee: '', payStatus: '未払い', payDate: '', note: '',
      links: [],                 // [{no, slot}]（画面上の紐付け）
      originalKeys: {},          // 開いた時点で保存済みだった紐付け（二重計上の確認を、新しく追加したものだけに行うため）
      hiddenInvalidCount: 0, allCasesInvalid: false,
      duplicates: [],            // 同じ担当者・同じ作業日の既存データ
      allowDuplicate: false,     // 「別の作業として追加」を選んだか
      picker: { useWorker: true, useDate: true, keyword: '' },
      saving: false
    };

    if (dayId) {
      const res = await Api.outsourceDayGet(dayId);
      osApplyDayToEditor(editor, res.day);
    } else if (options.presetCaseNo) {
      osApplyCasePreset(editor, options.presetCaseNo);
    }

    OutsourceState.editor = editor;
    osRenderEditor();
    document.getElementById('osEditor').style.display = 'flex';
    osUpdateBodyClass();
    document.getElementById('osCancelDayBtn').style.display = editor.dayId ? '' : 'none';
    document.getElementById('osEditorTitle').textContent = editor.dayId ? '外注費の編集' : '外注費の登録';
    if (!editor.dayId) osCheckDuplicates();
  } catch (err) {
    osShowError(err, '画面を開けませんでした。');
  }
}

/** GASから届いた作業日1件を、編集画面の状態に反映する */
function osApplyDayToEditor(editor, day) {
  editor.dayId = day.dayId;
  editor.updatedAt = day.updatedAt;
  editor.date = day.date;
  editor.workerId = day.workerId;
  editor.category = day.category;
  editor.fee = String(day.fee);
  editor.payStatus = day.payStatus;
  editor.payDate = day.payDate;
  editor.note = day.note;
  editor.hiddenInvalidCount = day.hiddenInvalidCount || 0;
  editor.allCasesInvalid = !!day.allCasesInvalid;
  // 「案件無効」の支払済は、無効な案件も表示されるが、保存内容には含めない（無効案件の紐付けはサーバーが残す）
  editor.links = day.cases.filter(c => c.valid).map(c => ({ no: String(c.no), slot: c.slot }));
  editor.originalKeys = {};
  editor.links.forEach(l => { editor.originalKeys[l.no + '|' + l.slot] = true; });
}

/**
 * 案件カードから開いたとき：その案件を最初から追加し、分かる範囲で作業日・担当者を提案する
 *   ・使われている施工枠が1つだけなら、その枠を自動で選ぶ（複数あるときは、利用者が選ぶ）
 *   ・その枠の施工日開始を作業日の初期値にする
 *   ・その枠の工事担当者のうち、外注担当者が1人だけなら、その人を担当者の初期値にする
 */
function osApplyCasePreset(editor, no) {
  const record = osFindRecord(no);
  if (!record) return;
  const slots = osGetUsedSlots(record);
  if (slots.length === 1) {
    const slot = slots[0];
    editor.links.push({ no: String(no), slot: slot.n });
    if (slot.start) editor.date = slot.start;
    const workerCandidates = OutsourceState.workers.filter(w => slot.workers.indexOf(w.name) !== -1);
    if (workerCandidates.length === 1) editor.workerId = workerCandidates[0].id;
  } else {
    // 枠が複数：案件を探しやすいよう、案件Noで候補を絞って開く（枠は利用者が選ぶ）
    editor.picker.keyword = String(no);
    editor.picker.useWorker = false;
    editor.picker.useDate = false;
  }
}

function osCloseEditor() {
  document.getElementById('osEditor').style.display = 'none';
  OutsourceState.editor = null;
  osUpdateBodyClass();
}

/** 入力フォーム全体を描き直す（入力途中の値は editor に反映済みのものを使う） */
function osRenderEditor() {
  const e = OutsourceState.editor;
  const workerOptions = OutsourceState.workers.map(w =>
    `<option value="${escapeAttr(w.id)}" ${w.id === e.workerId ? 'selected' : ''}>${escapeHtml(w.name)}</option>`).join('');
  // 既存データの担当者が、その後に外注権限でなくなっていても、選択肢に残す
  const workerKnown = !e.workerId || OutsourceState.workers.some(w => w.id === e.workerId);
  const extraWorkerOption = workerKnown ? '' :
    `<option value="${escapeAttr(e.workerId)}" selected>${escapeHtml(e.workerId)}（現在は外注権限なし）</option>`;

  document.getElementById('osEditorBody').innerHTML = `
    <div id="osDupBanner"></div>

    <div class="os-form-grid">
      <div class="form-group">
        <label>作業日 <span class="os-req">必須</span></label>
        <input type="date" id="osFDate" value="${escapeAttr(e.date)}" onclick="this.showPicker?.()">
      </div>
      <div class="form-group">
        <label>外注担当者 <span class="os-req">必須</span></label>
        <select id="osFWorker"><option value="">選択してください</option>${workerOptions}${extraWorkerOption}</select>
      </div>
      <div class="form-group">
        <label>1日分の外注費（円） <span class="os-req">必須</span></label>
        <input type="number" id="osFFee" inputmode="numeric" min="0" step="1" value="${escapeAttr(e.fee)}" placeholder="例：30000">
      </div>
      <div class="form-group">
        <label>区分（任意）</label>
        <input type="text" id="osFCategory" maxlength="30" value="${escapeAttr(e.category)}" placeholder="同じ人・同じ日に複数あるときの識別用">
      </div>
      <div class="form-group">
        <label>支払状況</label>
        <select id="osFPay">
          <option value="未払い" ${e.payStatus === '未払い' ? 'selected' : ''}>未払い</option>
          <option value="支払済" ${e.payStatus === '支払済' ? 'selected' : ''}>支払済</option>
        </select>
      </div>
      <div class="form-group" id="osFPayDateGroup" style="${e.payStatus === '支払済' ? '' : 'display:none;'}">
        <label>支払日 <span class="os-req">必須</span></label>
        <input type="date" id="osFPayDate" value="${escapeAttr(e.payDate)}" onclick="this.showPicker?.()">
      </div>
    </div>
    <div class="form-group">
      <label>備考（任意）</label>
      <textarea id="osFNote" rows="2" maxlength="500">${escapeHtml(e.note)}</textarea>
    </div>

    <div class="os-section-title"><span class="material-symbols-outlined">assignment</span> 作業した案件（${e.links.length}件）</div>
    <div class="os-note">外注費は案件の数に関係なく1回だけ計上されます。案件ごとの配分は行いません。</div>
    ${e.hiddenInvalidCount > 0 ? `<div class="os-note">※ 削除された案件への紐付けが ${e.hiddenInvalidCount} 件あります（表示されません。保存しても残ります）。</div>` : ''}
    ${e.allCasesInvalid ? '<div class="os-note os-note-warn">※ 紐付けた案件がすべて削除されています。内容の確認のみ行えます。</div>' : ''}
    <div id="osLinkList"></div>

    <div class="os-picker">
      <div class="os-picker-title">案件を追加</div>
      <div class="os-picker-filters">
        <label class="os-check"><input type="checkbox" id="osPUseWorker" ${e.picker.useWorker ? 'checked' : ''}> 選んだ担当者の案件だけ</label>
        <label class="os-check"><input type="checkbox" id="osPUseDate" ${e.picker.useDate ? 'checked' : ''}> 作業日を含む施工期間だけ</label>
      </div>
      <input type="text" id="osPKeyword" value="${escapeAttr(e.picker.keyword)}" placeholder="キーワード（No、案件名、施主名、住所、発注元）">
      <div id="osPickerResult"></div>
    </div>`;

  osBindEditorInputs();
  osRenderLinkList();
  osRenderPicker();
  osRenderDupBanner(); // 同じ担当者・同じ作業日の既存データがあれば、案内を出す
}

/** 入力欄の変更を editor に反映するための設定（描き直しのたびに行う） */
function osBindEditorInputs() {
  const e = OutsourceState.editor;
  const on = (id, event, fn) => document.getElementById(id).addEventListener(event, fn);

  on('osFDate', 'change', (ev) => { e.date = ev.target.value; osRenderPicker(); osCheckDuplicates(); });
  on('osFWorker', 'change', (ev) => { e.workerId = ev.target.value; osRenderPicker(); osCheckDuplicates(); });
  on('osFFee', 'input', (ev) => { e.fee = ev.target.value; });
  on('osFCategory', 'input', (ev) => { e.category = ev.target.value; });
  on('osFNote', 'input', (ev) => { e.note = ev.target.value; });
  on('osFPayDate', 'change', (ev) => { e.payDate = ev.target.value; });
  on('osFPay', 'change', (ev) => {
    e.payStatus = ev.target.value;
    document.getElementById('osFPayDateGroup').style.display = e.payStatus === '支払済' ? '' : 'none';
    // 支払済にしたとき、支払日が空なら今日を入れる（変更できる）
    if (e.payStatus === '支払済' && !e.payDate) {
      e.payDate = osToday();
      document.getElementById('osFPayDate').value = e.payDate;
    }
  });
  on('osPUseWorker', 'change', (ev) => { e.picker.useWorker = ev.target.checked; osRenderPicker(); });
  on('osPUseDate', 'change', (ev) => { e.picker.useDate = ev.target.checked; osRenderPicker(); });
  on('osPKeyword', 'input', (ev) => { e.picker.keyword = ev.target.value; osRenderPicker(); });
}

/** 紐付け済みの案件の一覧を表示する */
function osRenderLinkList() {
  const e = OutsourceState.editor;
  const box = document.getElementById('osLinkList');
  if (e.links.length === 0) {
    box.innerHTML = '<div class="os-empty-small">まだ案件が追加されていません</div>';
    return;
  }
  box.innerHTML = e.links.map((l, i) => {
    const rec = osFindRecord(l.no);
    const title = rec ? `No.${escapeHtml(l.no)} ${escapeHtml(rec.案件名)}` : `No.${escapeHtml(l.no)}`;
    const slot = rec ? osGetUsedSlots(rec).find(s => s.n === l.slot) : null;
    const detail = slot ? [slot.start ? osShortDate(slot.start) + (slot.end && slot.end !== slot.start ? '〜' + osShortDate(slot.end) : '') : '', slot.content, slot.workers.join('・')].filter(Boolean).join(' / ') : '';
    return `
    <div class="os-link-row">
      <div class="os-link-main">
        <div class="os-link-title">${title}<span class="os-slot-badge">枠${l.slot}</span></div>
        ${detail ? `<div class="os-link-sub">${escapeHtml(detail)}</div>` : ''}
      </div>
      <button type="button" class="os-icon-btn" data-os-action="remove-link" data-index="${i}" aria-label="この案件を外す"><span class="material-symbols-outlined">close</span></button>
    </div>`;
  }).join('');
}

// ---------------------------------------------------------------------
// 案件の候補（読み込み済みの案件データから、画面上で絞り込む）
// ---------------------------------------------------------------------

/** 条件に合う案件の候補を作る。1つの案件に複数の施工枠があるときは、枠ごとに合うかを持たせる */
function osBuildCandidates() {
  const e = OutsourceState.editor;
  const p = e.picker;
  const worker = OutsourceState.workers.find(w => w.id === e.workerId);
  const useWorker = p.useWorker && !!worker;      // 担当者が未選択のときは、この条件は使わない
  const useDate = p.useDate && !!e.date;
  const keyword = normalizeText(p.keyword || ''); // 02_utils.js の正規化（全角半角・大文字小文字をそろえる）
  const hasCondition = useWorker || useDate || keyword !== '';
  if (!hasCondition) return { hasCondition: false, list: [] };

  const list = [];
  (allRecordsCache || []).forEach(rec => {
    if (keyword) {
      const hay = normalizeText([rec.No, rec.案件名, rec.施主名, rec.現場住所, rec.発注元].join(' '));
      if (hay.indexOf(keyword) === -1) return;
    }
    const slots = osGetUsedSlots(rec).map(s => {
      const lastDay = s.end || s.start;
      return Object.assign({}, s, {
        matchWorker: !!worker && s.workers.indexOf(worker.name) !== -1,
        matchDate: !!e.date && !!s.start && s.start <= e.date && e.date <= lastDay
      });
    });
    // 担当者・作業日の条件は、「同じ施工枠が両方に合う」ものだけを残す
    const matched = slots.filter(s => (!useWorker || s.matchWorker) && (!useDate || s.matchDate));
    if ((useWorker || useDate) && matched.length === 0) return;
    list.push({ rec: rec, slots: slots, matched: matched.length > 0 });
  });

  // 条件に合う枠を持つ案件を上に。同順位は案件No の新しい順
  list.sort((a, b) => (b.matched - a.matched) || (Number(b.rec.No) - Number(a.rec.No)));
  return { hasCondition: true, list: list };
}

function osRenderPicker() {
  const e = OutsourceState.editor;
  const box = document.getElementById('osPickerResult');
  if (!box) return;

  if (!allRecordsCache) {
    box.innerHTML = '<div class="os-empty-small">案件データを読み込み中です。しばらくしてから開き直してください。</div>';
    return;
  }

  const result = osBuildCandidates();
  if (!result.hasCondition) {
    box.innerHTML = '<div class="os-empty-small">担当者・作業日を選ぶか、キーワードを入力すると案件が表示されます。</div>';
    return;
  }
  if (result.list.length === 0) {
    box.innerHTML = '<div class="os-empty-small">該当する案件がありません。上の条件のチェックを外すか、キーワードで探してください。</div>';
    return;
  }

  const added = {};
  e.links.forEach(l => { added[l.no + '|' + l.slot] = true; });
  const shown = result.list.slice(0, OUTSOURCE_MAX_CANDIDATES);

  box.innerHTML = shown.map(c => {
    const slotHtml = c.slots.length === 0
      ? '<div class="os-link-sub">施工枠が未登録のため、追加できません（案件の工事予定を先に入力してください）</div>'
      : c.slots.map(s => {
          const isAdded = !!added[c.rec.No + '|' + s.n];
          const period = s.start ? osShortDate(s.start) + (s.end && s.end !== s.start ? '〜' + osShortDate(s.end) : '') : '日付なし';
          const marks = [s.matchWorker ? '担当者一致' : '', s.matchDate ? '日程一致' : ''].filter(Boolean).join('・');
          return `
          <button type="button" class="os-slot-btn ${isAdded ? 'os-slot-added' : ''}" ${isAdded ? 'disabled' : ''}
            data-os-action="add-link" data-no="${escapeAttr(c.rec.No)}" data-slot="${s.n}">
            <span class="os-slot-badge">枠${s.n}</span>
            <span class="os-slot-text">${escapeHtml(period)}${s.content ? ' / ' + escapeHtml(s.content) : ''}${s.workers.length ? ' / ' + escapeHtml(s.workers.join('・')) : ''}</span>
            ${marks ? `<span class="os-match">${escapeHtml(marks)}</span>` : ''}
            <span class="os-slot-act">${isAdded ? '追加済' : '追加'}</span>
          </button>`;
        }).join('');
    return `
    <div class="os-cand">
      <div class="os-cand-title">No.${escapeHtml(c.rec.No)} ${escapeHtml(c.rec.案件名)}<small>${escapeHtml(c.rec.発注元 || '')}</small></div>
      ${slotHtml}
    </div>`;
  }).join('') + (result.list.length > shown.length
    ? `<div class="os-empty-small">ほかにも ${result.list.length - shown.length} 件あります。キーワードで絞り込んでください。</div>` : '');
}

// ---------------------------------------------------------------------
// 同じ担当者・同じ作業日の既存データの確認（二重登録の防止）
// ---------------------------------------------------------------------

/** 新規登録中に、担当者・作業日が決まったら、同じ組み合わせの既存データを探して知らせる */
async function osCheckDuplicates() {
  const e = OutsourceState.editor;
  if (!e || e.dayId) return; // 編集中は確認しない
  const banner = document.getElementById('osDupBanner');
  if (!e.workerId || !e.date) { e.duplicates = []; if (banner) banner.innerHTML = ''; return; }

  const key = e.workerId + '|' + e.date;
  e.dupKey = key;
  try {
    const res = await Api.outsourceFindDays(e.workerId, e.date);
    if (OutsourceState.editor !== e || e.dupKey !== key) return; // 確認中に条件が変わっていたら捨てる
    e.duplicates = res.days || [];
    osRenderDupBanner();
  } catch (err) {
    console.warn('同日データの確認に失敗しました:', err.message); // 保存時にサーバーが確認するため、ここでは止めない
  }
}

function osRenderDupBanner() {
  const e = OutsourceState.editor;
  const banner = document.getElementById('osDupBanner');
  if (!banner) return;
  if (!e.duplicates || e.duplicates.length === 0 || e.dayId) { banner.innerHTML = ''; return; }

  banner.innerHTML = `
    <div class="os-dup">
      <div class="os-dup-title"><span class="material-symbols-outlined">warning</span> 同じ担当者・同じ作業日のデータが既にあります</div>
      ${e.duplicates.map(d => `
        <button type="button" class="os-dup-btn" data-os-action="open-existing" data-day-id="${escapeAttr(d.dayId)}">
          既存を開いて案件を追加する：${osYen(d.fee)}・${escapeHtml(d.payStatus)}・案件${d.caseCount}件${d.category ? '・' + escapeHtml(d.category) : ''}
        </button>`).join('')}
      <label class="os-check"><input type="checkbox" id="osAllowDup" ${e.allowDuplicate ? 'checked' : ''}> 別の作業（別料金など）として追加する</label>
    </div>`;
  document.getElementById('osAllowDup').addEventListener('change', (ev) => { e.allowDuplicate = ev.target.checked; });
}

/** 既存の作業日を開き、いま画面で選んでいる案件を、その作業日に加える */
async function osOpenExistingDay(dayId) {
  const e = OutsourceState.editor;
  const pending = e.links.slice(); // いま選んでいる案件（既存へ加える）
  try {
    const res = await Api.outsourceDayGet(dayId);
    osApplyDayToEditor(e, res.day);
    pending.forEach(l => {
      if (!e.links.some(x => x.no === l.no && x.slot === l.slot)) e.links.push(l);
    });
    e.requestId = osNewRequestId();
    e.duplicates = [];
    document.getElementById('osCancelDayBtn').style.display = '';
    document.getElementById('osEditorTitle').textContent = '外注費の編集';
    osRenderEditor();
    showToast('既存の作業日を開きました。内容を確認して保存してください。');
  } catch (err) {
    osShowError(err, '既存データを開けませんでした。');
  }
}

// ---------------------------------------------------------------------
// 編集画面のボタン操作・保存・取消
// ---------------------------------------------------------------------
function osHandleEditorClick(ev) {
  const btn = ev.target.closest('[data-os-action]');
  if (!btn) return;
  const e = OutsourceState.editor;
  const action = btn.dataset.osAction;

  if (action === 'close-editor') osCloseEditor();
  else if (action === 'save') osSaveEditor();
  else if (action === 'cancel-day') osCancelDay();
  else if (action === 'open-existing') osOpenExistingDay(btn.dataset.dayId);
  else if (action === 'add-link' && e) {
    e.links.push({ no: String(btn.dataset.no), slot: Number(btn.dataset.slot) });
    // 最初の案件を追加したとき、作業日・担当者が未入力なら、その枠の情報から提案する
    osSuggestFromFirstLink(e);
    osRenderEditor();
  }
  else if (action === 'remove-link' && e) {
    e.links.splice(Number(btn.dataset.index), 1);
    osRenderEditor();
  }
}

/** 案件を追加した直後の自動提案：担当者が未選択のとき、その枠の工事担当者に外注担当者が1人だけいれば選ぶ */
function osSuggestFromFirstLink(e) {
  if (e.links.length !== 1 || e.dayId) return;
  const l = e.links[0];
  const rec = osFindRecord(l.no);
  if (!rec) return;
  const slot = osGetUsedSlots(rec).find(s => s.n === l.slot);
  if (!slot) return;
  if (!e.workerId) {
    const candidates = OutsourceState.workers.filter(w => slot.workers.indexOf(w.name) !== -1);
    if (candidates.length === 1) { e.workerId = candidates[0].id; osCheckDuplicates(); }
  }
}

/** 入力内容の確認（サーバーでも確認するが、先に分かりやすく知らせる） */
function osValidateEditor(e) {
  if (!e.date) return '作業日を入力してください。';
  if (!e.workerId) return '外注担当者を選択してください。';
  if (e.fee === '' || !/^\d+$/.test(String(e.fee))) return '外注費は0以上の整数（円）で入力してください。';
  if (e.payStatus === '支払済' && !e.payDate) return '支払済の場合は、支払日を入力してください。';
  if (e.links.length === 0) return '作業した案件（と施工枠）を1件以上追加してください。';
  return '';
}

/**
 * 二重計上の確認：新しく追加した案件の施工枠に、案件別の外注費（外注費N）が入っていれば知らせる
 * 日当制と案件別の両方に金額があると、合算したときに二重になる可能性があるため。
 */
async function osConfirmCaseFeeOverlap(e) {
  const overlaps = [];
  e.links.forEach(l => {
    if (e.originalKeys[l.no + '|' + l.slot]) return; // 以前から保存済みのものは、確認しない
    const rec = osFindRecord(l.no);
    if (!rec) return;
    const slot = osGetUsedSlots(rec).find(s => s.n === l.slot);
    if (slot && slot.caseFee > 0) overlaps.push(`No.${l.no} ${rec.案件名}（枠${l.slot}）：${osYen(slot.caseFee)}`);
  });
  if (overlaps.length === 0) return true;

  const res = await Swal.fire({
    icon: 'warning',
    title: '案件別の外注費が入力されています',
    html: `次の施工枠には、案件側の「外注費」が既に入力されています。<br>日当制の外注費と二重に計上されていませんか？<br><br>
           <div style="text-align:left; font-size:14px;">${overlaps.map(escapeHtml).join('<br>')}</div>`,
    showCancelButton: true,
    confirmButtonText: 'このまま保存',
    cancelButtonText: '戻って確認',
    confirmButtonColor: '#2ecc71'
  });
  return res.isConfirmed;
}

async function osSaveEditor() {
  const e = OutsourceState.editor;
  if (!e || e.saving) return;

  const message = osValidateEditor(e);
  if (message) { Swal.fire({ icon: 'warning', title: '入力を確認してください', text: message }); return; }
  if (!(await osConfirmCaseFeeOverlap(e))) return;

  const saveBtn = document.getElementById('osSaveBtn');
  e.saving = true;
  saveBtn.disabled = true;
  try {
    const res = await Api.outsourceDaySave({
      dayId: e.dayId || '', date: e.date, category: e.category.trim(), workerId: e.workerId,
      fee: Number(e.fee), payStatus: e.payStatus, payDate: e.payStatus === '支払済' ? e.payDate : '',
      note: e.note.trim(), links: e.links, requestId: e.requestId,
      allowDuplicate: e.allowDuplicate, expectedUpdatedAt: e.updatedAt
    });

    // サーバーの確認：同じ担当者・同じ作業日が既にある（保存はされていない）
    if (res.needsConfirm) {
      e.duplicates = res.duplicates || [];
      osRenderDupBanner();
      document.getElementById('osEditorBody').scrollTo({ top: 0, behavior: 'smooth' });
      Swal.fire({ icon: 'info', title: '同じ担当者・同じ作業日のデータがあります',
        text: '上の案内から「既存を開いて案件を追加」するか、別の作業として追加する場合はチェックを入れて、もう一度保存してください。' });
      return;
    }

    showToast(res.unchanged ? '変更はありませんでした。' : '外注費を保存しました。');
    osCloseEditor();
    osAfterDataChanged();
  } catch (err) {
    osShowError(err, '保存に失敗しました。');
  } finally {
    e.saving = false;
    saveBtn.disabled = false;
  }
}

async function osCancelDay() {
  const e = OutsourceState.editor;
  if (!e || !e.dayId) return;
  const res = await Swal.fire({
    icon: 'warning', title: 'この外注作業を取り消しますか？',
    text: 'データは削除されず「取消」として残ります（履歴にも記録されます）。一覧と集計からは外れます。',
    showCancelButton: true, confirmButtonText: '取り消す', cancelButtonText: 'やめる', confirmButtonColor: '#ef4444'
  });
  if (!res.isConfirmed) return;
  try {
    await Api.outsourceDayCancel(e.dayId, e.updatedAt);
    showToast('外注作業を取り消しました。');
    osCloseEditor();
    osAfterDataChanged();
  } catch (err) {
    osShowError(err, '取り消しに失敗しました。');
  }
}

/** 保存・取消のあと：案件カードの表示と、開いている一覧を最新にする */
function osAfterDataChanged() {
  OutsourceState.linkMap = null;
  OutsourceState.linkMapPromise = null;
  osRefreshAllCaseInfo();
  const screen = document.getElementById('osScreen');
  if (screen && screen.style.display !== 'none') osLoadMonth(OutsourceState.month);
}

// =====================================================================
// 案件カードとの連携（05_search.js から呼ばれる）
// =====================================================================

/** 案件ごとの外注作業の有無を、1回だけ読み込む（全カードで共有） */
function osEnsureLinkMap() {
  if (OutsourceState.linkMap) return Promise.resolve(OutsourceState.linkMap);
  if (!OutsourceState.linkMapPromise) {
    OutsourceState.linkMapPromise = Api.outsourceLinkMap()
      .then(res => { OutsourceState.linkMap = res.map || {}; return OutsourceState.linkMap; })
      .catch(err => { OutsourceState.linkMapPromise = null; throw err; });
  }
  return OutsourceState.linkMapPromise;
}

/** 案件カード内の「外注作業」欄を表示する（案件別の外注費は表示しない） */
async function renderCaseOutsourceInfo(no) {
  const box = document.getElementById(`outsourceInfo_${no}`);
  if (!box) return;
  box.textContent = '外注作業：確認中...';
  try {
    const map = await osEnsureLinkMap();
    const target = document.getElementById(`outsourceInfo_${no}`); // 待っている間にカードが描き直されていても、最新の欄へ出す
    if (!target) return;
    const items = map[String(no)] || [];
    if (items.length === 0) {
      target.innerHTML = '<span class="os-case-none">外注作業：なし</span>';
      return;
    }
    target.innerHTML = '<span class="os-case-has">外注作業：</span>' + items.map(i => `
      <button type="button" class="os-case-link" onclick="openOutsourceEditor('${escapeForJsAttr(i.dayId)}')">
        ${osShortDate(i.date)} ${escapeHtml(i.workerName)}（枠${i.slot}）${i.payStatus === '未払い' ? '<small>未払い</small>' : ''}
      </button>`).join('');
  } catch (err) {
    const target = document.getElementById(`outsourceInfo_${no}`);
    if (target) target.textContent = '外注作業：読み込めませんでした';
  }
}

/** 表示中のすべての案件カードの外注作業欄を更新する */
function osRefreshAllCaseInfo() {
  document.querySelectorAll('[id^="outsourceInfo_"]').forEach(el => {
    renderCaseOutsourceInfo(el.id.replace('outsourceInfo_', ''));
  });
}

/** 案件カードの「外注作業を紐付ける」ボタン */
function openOutsourceFromCase(no) {
  openOutsourceEditor(null, { presetCaseNo: String(no) });
}
