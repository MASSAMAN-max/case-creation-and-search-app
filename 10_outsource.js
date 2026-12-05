// =====================================================================
// 10_outsource.js ― 外注費管理の画面
// ---------------------------------------------------------------------
// 【目的】外注担当者の外注費を「外注担当者 × 作業日」で管理する画面。
//   外注管理から、工事セット（案件・工事内容・請求金額・外注費）を登録できる。
//   記録は外注管理用シートだけで持つ（案件データ・カレンダーには書かない）。
//
// 【報酬方式（日当と外注費は、どちらか一方しか入れられない）】
//   日当   … 作業日に「日当」を1つ入力。工事セットの外注費は入力できない
//   案件別 … 作業日の日当は入力できない。工事セットごとに「外注費」を入力する
//   その日の外注費 ＝ 日当方式なら日当、案件別方式なら工事セットの外注費の合計
//
// 【画面】
//   ① 外注費管理画面（全画面）… 月別の集計と一覧。ヘッダーの「外注費管理」ボタンから開く
//   ② 入力・編集画面（モーダル）… 作業日・担当者・方式・金額・工事セットの登録。案件カードからも開く
//
// 【日当の自動表示】
//   同じ外注担当者・同じ作業日の記録が既にあれば、その作業日を自動で開き、日当（方式）を表示する。
//   別の作業（別料金など）として登録したいときは、画面上のボタンで切り替える。
//
// 【既存コードとの関係】
//   ・案件データは allRecordsCache（05_search.js が読み込み済みのもの）を「読むだけ」。変更しない
//   ・GAS通信は Api（03_api_auth.js）経由。GAS側は 13_外注費管理.js
//   ・案件カード（05_search.js）からは、このファイルの
//       renderCaseOutsourceInfo(案件No) / openOutsourceFromCase(案件No)
//     だけを呼ぶ（このファイルが無くても、カードは typeof で確認して壊れない）
//   ・画面を作るHTMLは、初回に開くときに body へ追加する（index.html にはボタンしか置かない）
// =====================================================================

// ---------------------------------------------------------------------
// 状態（この画面だけで使う）
// ---------------------------------------------------------------------
const OutsourceState = {
  bootstrapped: false,   // 担当者一覧などを読み込み済みか
  workers: [],           // 外注担当者（[{id, name}]）。権限「外注」のユーザー
  month: '',             // 表示中の月（yyyy-MM）
  monthData: null,       // 月別一覧のGAS応答（days／summary／byWorker／byPayDate）
  filter: { workerId: '', payStatus: '' }, // 一覧の絞り込み（画面上だけで行う）
  linkMap: null,         // 案件No → 外注作業の一覧（案件カード表示用）
  linkMapPromise: null,  // 読み込み中のPromise（二重に読みに行かないため）
  editor: null           // 入力・編集画面の状態（開いている間だけ）
};

// 報酬方式の値（GAS側の OUTSOURCE_MODE_* と同じ）
const OS_MODE_DAILY = '日当';
const OS_MODE_PER_CASE = '案件別';

// 案件の選択候補に出す最大件数（多すぎると探しにくいため）
const OUTSOURCE_MAX_CANDIDATES = 30;
// 施工枠の番号の上限（案件データ側の最大セット数）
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

/** 案件の「使われている施工枠」の一覧を作る（案件側の工事内容・担当者・施工日のどれかが入っている枠）。候補の絞り込みと初期値の提案に使う */
function osGetUsedSlots(record) {
  const slots = [];
  for (let n = 1; n <= OUTSOURCE_MAX_SLOT; n++) {
    if (!(`工事内容${n}` in record) && !(`施工日${n}開始` in record)) continue;
    const start = record[`施工日${n}開始`] || '';
    const end = record[`施工日${n}終了`] || '';
    const content = String(record[`工事内容${n}`] || '').trim();
    const workers = osSplitNames(record[`工事担当者${n}`]);
    if (!start && !end && !content && workers.length === 0) continue;
    slots.push({ n: n, start: start, end: end, content: content, workers: workers });
  }
  return slots;
}

/** 金額の入力文字列を整数にする。空欄・不正は null（検証は osValidateEditor で行う） */
function osToInt(value) {
  const s = String(value == null ? '' : value).trim();
  return /^\d+$/.test(s) ? Number(s) : null;
}

/** エラー表示を1か所にまとめる */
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

/** 月の集計（総外注費・方式別の内訳・担当者別・支払日別）を表示する */
function osRenderSummary() {
  const data = OutsourceState.monthData;
  const s = data.summary;

  const workerRows = data.byWorker.map(w => `
    <tr>
      <td>${escapeHtml(w.workerName)}</td>
      <td class="num">${w.dayCount}日</td>
      <td class="num">${w.caseCount}件</td>
      <td class="num">${osYen(w.total)}</td>
      <td class="num os-unpaid">${w.unpaidTotal ? osYen(w.unpaidTotal) : '-'}</td>
    </tr>`).join('');

  const payDateRows = data.byPayDate.map(p => `
    <tr><td>${osShortDate(p.payDate)}</td><td class="num">${p.count}件</td><td class="num">${osYen(p.total)}</td></tr>`).join('');

  document.getElementById('osSummary').innerHTML = `
    <div class="os-total-card">
      <div class="os-total-label">${escapeHtml(OutsourceState.month.replace('-', '年'))}月の総外注費</div>
      <div class="os-total-value">${osYen(s.total)}</div>
      <div class="os-total-break">
        <div><span>日当方式</span><b>${osYen(s.dailyTotal)}</b></div>
        <div><span>案件別方式</span><b>${osYen(s.perCaseTotal)}</b></div>
        <div><span>未払い</span><b class="os-unpaid">${osYen(s.unpaidTotal)}</b><small>${s.dayCount}日分</small></div>
      </div>
      <div class="os-note">請求金額（外注管理に登録した分・参考）：${osYen(s.billingTotal)}　※外注費とは合算していません</div>
    </div>

    <details class="os-details" ${data.byWorker.length ? 'open' : ''}>
      <summary>担当者別</summary>
      ${data.byWorker.length ? `
      <div class="os-table-wrap"><table class="os-table">
        <thead><tr><th>担当者</th><th>作業日数</th><th>施工案件</th><th>外注費</th><th>未払い</th></tr></thead>
        <tbody>${workerRows}</tbody>
      </table></div>` : '<div class="os-empty-small">データがありません</div>'}
    </details>

    <details class="os-details">
      <summary>支払日別（支払済）</summary>
      ${data.byPayDate.length ? `
      <div class="os-table-wrap"><table class="os-table">
        <thead><tr><th>支払日</th><th>件数</th><th>金額</th></tr></thead>
        <tbody>${payDateRows}</tbody>
      </table></div>` : '<div class="os-empty-small">データがありません</div>'}
    </details>`;
}

/** 一覧（絞り込み後）を表示する */
function osRenderList() {
  const data = OutsourceState.monthData;
  if (!data) return;
  const f = OutsourceState.filter;
  const rows = data.days.filter(d =>
    (!f.workerId || d.workerId === f.workerId) && (!f.payStatus || d.payStatus === f.payStatus));

  const subtotal = rows.reduce((sum, d) => sum + d.amount, 0);
  const isFiltered = !!(f.workerId || f.payStatus);
  document.getElementById('osListInfo').textContent =
    `${rows.length}件${isFiltered ? '（絞り込み中）' : ''}　合計 ${osYen(subtotal)}`;

  if (rows.length === 0) {
    document.getElementById('osList').innerHTML = '<div class="os-empty">この月の外注作業はありません</div>';
    return;
  }

  document.getElementById('osList').innerHTML = rows.map(d => {
    const paid = d.payStatus === '支払済';
    const perCase = d.payMode === OS_MODE_PER_CASE;
    const setHtml = d.sets.map(s => `
      <span class="os-case-chip ${s.valid ? '' : 'os-case-invalid'}">No.${escapeHtml(s.no)} ${escapeHtml(s.caseName)}${s.content ? '・' + escapeHtml(s.content) : ''}${perCase && s.fee !== null ? '・' + osYen(s.fee) : ''}${s.valid ? '' : '（案件無効）'}</span>`).join('');
    return `
    <button type="button" class="os-day-card" data-os-action="edit" data-day-id="${escapeAttr(d.dayId)}">
      <div class="os-day-top">
        <span class="os-day-date">${osShortDate(d.date)}</span>
        <span class="os-day-worker">${escapeHtml(d.workerName)}${d.category ? `<small>（${escapeHtml(d.category)}）</small>` : ''}</span>
        <span class="os-day-fee">${osYen(d.amount)}</span>
      </div>
      <div class="os-day-mid">
        <span class="os-badge os-badge-mode">${escapeHtml(d.payMode)}</span>
        <span class="os-badge ${paid ? 'os-badge-paid' : 'os-badge-unpaid'}">${escapeHtml(d.payStatus)}${paid && d.payDate ? ' ' + osShortDate(d.payDate) : ''}</span>
        ${d.allCasesInvalid ? '<span class="os-badge os-badge-invalid">案件無効</span>' : ''}
      </div>
      <div class="os-day-cases">${setHtml}</div>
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

/** 入力・編集画面の、新規登録の初期状態を作る */
function osNewEditorState() {
  return {
    dayId: null, updatedAt: '', requestId: osNewRequestId(),
    date: osToday(), workerId: '', category: '', payMode: OS_MODE_DAILY, dailyWage: '',
    payStatus: '未払い', payDate: '', note: '',
    sets: [],                  // 工事セット：[{linkId, no, content, billing, fee}]（linkIdが空＝新規）
    hiddenInvalidCount: 0, allCasesInvalid: false,
    duplicates: [],            // 同じ担当者・同じ作業日の既存データ（複数あるとき、選んでもらう）
    allowDuplicate: false,     // 「別の作業として追加」を選んだか
    autoOpened: null,          // 既存の作業日を自動で開いたときの情報（別の作業として入力し直すために使う）
    picker: { useDate: true, keyword: '' },
    saving: false
  };
}

/**
 * 入力・編集画面を開く
 *   dayId … 編集する作業日ID。null なら新規登録
 *   options.presetCaseNo … 案件カードから開いたときの案件No（その案件の工事セットを最初から追加する）
 */
async function openOutsourceEditor(dayId, options = {}) {
  osEnsureDom();
  try {
    await osBootstrap();

    // 案件データがまだ読み込み中なら待つ（案件の候補・初期値の提案に使うため）
    if (!allRecordsCache && recordsLoadingPromise) await recordsLoadingPromise;

    const editor = osNewEditorState();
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
  editor.payMode = day.payMode;
  editor.dailyWage = day.dailyWage === null ? '' : String(day.dailyWage);
  editor.payStatus = day.payStatus;
  editor.payDate = day.payDate;
  editor.note = day.note;
  editor.hiddenInvalidCount = day.hiddenInvalidCount || 0;
  editor.allCasesInvalid = !!day.allCasesInvalid;
  // 「案件無効」の支払済は、無効な案件も表示されるが、保存内容には含めない（無効案件の工事セットはサーバーが残す）
  editor.sets = day.sets.filter(s => s.valid).map(s => ({
    linkId: s.linkId, no: String(s.no), caseName: s.caseName, content: s.content,
    billing: s.billing === null ? '' : String(s.billing), fee: s.fee === null ? '' : String(s.fee)
  }));
}

/**
 * 工事セットの初期値の提案：その案件の施工期間に作業日を含む枠があればその枠、
 * 無ければ、使われている枠が1つだけのときその枠の「工事内容」を使う（編集できる）
 */
function osSuggestContent(record, date) {
  const slots = osGetUsedSlots(record);
  const hit = slots.find(s => s.start && s.start <= date && date <= (s.end || s.start));
  if (hit) return hit.content;
  return slots.length === 1 ? slots[0].content : '';
}

/** 案件の工事セット（新規）を1件つくる */
function osNewSetFor(no, date) {
  const record = osFindRecord(no);
  return { linkId: '', no: String(no), caseName: record ? record.案件名 : '',
           content: record ? osSuggestContent(record, date) : '', billing: '', fee: '' };
}

/** 案件カードから開いたとき：その案件の工事セットを最初から追加し、分かる範囲で作業日を提案する */
function osApplyCasePreset(editor, no) {
  const record = osFindRecord(no);
  if (!record) return;
  const slots = osGetUsedSlots(record);
  // 案件の施工枠が1つだけで日付が入っていれば、その日を作業日の初期値にする（変更できる）
  if (slots.length === 1 && slots[0].start) editor.date = slots[0].start;
  editor.sets.push(osNewSetFor(no, editor.date));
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
  const isDaily = e.payMode === OS_MODE_DAILY;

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
        <label>報酬方式 <span class="os-req">必須</span></label>
        <select id="osFMode">
          <option value="${OS_MODE_DAILY}" ${isDaily ? 'selected' : ''}>日当（1日の固定額）</option>
          <option value="${OS_MODE_PER_CASE}" ${!isDaily ? 'selected' : ''}>案件別（工事セットごとの外注費）</option>
        </select>
      </div>
      <div class="form-group" id="osFWageGroup" style="${isDaily ? '' : 'display:none;'}">
        <label>日当（円） <span class="os-req">必須</span></label>
        <input type="number" id="osFWage" inputmode="numeric" min="0" step="1" value="${escapeAttr(e.dailyWage)}" placeholder="例：30000">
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

    <div class="os-amount-box">この日の外注費：<b id="osAmountPreview">¥0</b></div>

    <div class="os-section-title"><span class="material-symbols-outlined">assignment</span> 工事セット（<span id="osSetCount">0</span>件）</div>
    <div class="os-note">日当方式では外注費は日当のみ。案件別方式では、工事セットごとの外注費の合計になります（どちらか一方だけ入力できます）。</div>
    ${e.hiddenInvalidCount > 0 ? `<div class="os-note">※ 削除された案件の工事セットが ${e.hiddenInvalidCount} 件あります（表示されません。保存しても残ります）。</div>` : ''}
    ${e.allCasesInvalid ? '<div class="os-note os-note-warn">※ 工事セットの案件がすべて削除されています。内容の確認のみ行えます。</div>' : ''}
    <div id="osSetList"></div>

    <div class="os-picker">
      <div class="os-picker-title">案件を追加</div>
      <div class="os-picker-filters">
        <label class="os-check"><input type="checkbox" id="osPUseDate" ${e.picker.useDate ? 'checked' : ''}> 作業日を含む施工期間の案件だけ</label>
      </div>
      <input type="text" id="osPKeyword" value="${escapeAttr(e.picker.keyword)}" placeholder="キーワード（No、案件名、施主名、住所、発注元）">
      <div id="osPickerResult"></div>
    </div>`;

  osBindEditorInputs();
  osRenderSetList();
  osRenderPicker();
  osRenderDupBanner(); // 同じ担当者・同じ作業日の既存データがあれば、案内を出す
}

/** 入力欄の変更を editor に反映するための設定（描き直しのたびに行う） */
function osBindEditorInputs() {
  const e = OutsourceState.editor;
  const on = (id, event, fn) => document.getElementById(id).addEventListener(event, fn);

  // 自動で開いた既存の記録のまま作業日・担当者を変えると、既存の記録を書き換えてしまう。
  // そのため、新規入力に戻してから、変更後の組み合わせで改めて確認する
  on('osFDate', 'change', (ev) => {
    if (e.autoOpened) { osLeaveAutoOpened({ date: ev.target.value }); return; }
    e.date = ev.target.value; osRenderPicker(); osCheckDuplicates();
  });
  on('osFWorker', 'change', (ev) => {
    if (e.autoOpened) { osLeaveAutoOpened({ workerId: ev.target.value }); return; }
    e.workerId = ev.target.value; osCheckDuplicates();
  });
  on('osFWage', 'input', (ev) => { e.dailyWage = ev.target.value; osUpdateAmountPreview(); });
  on('osFCategory', 'input', (ev) => { e.category = ev.target.value; });
  on('osFNote', 'input', (ev) => { e.note = ev.target.value; });
  on('osFPayDate', 'change', (ev) => { e.payDate = ev.target.value; });
  on('osFMode', 'change', (ev) => {
    // 日当と外注費は、どちらか一方しか入れられない：方式を切り替えると、使えない側の入力欄は消える
    e.payMode = ev.target.value;
    document.getElementById('osFWageGroup').style.display = e.payMode === OS_MODE_DAILY ? '' : 'none';
    osRenderSetList();
  });
  on('osFPay', 'change', (ev) => {
    e.payStatus = ev.target.value;
    document.getElementById('osFPayDateGroup').style.display = e.payStatus === '支払済' ? '' : 'none';
    // 支払済にしたとき、支払日が空なら今日を入れる（変更できる）
    if (e.payStatus === '支払済' && !e.payDate) {
      e.payDate = osToday();
      document.getElementById('osFPayDate').value = e.payDate;
    }
  });
  on('osPUseDate', 'change', (ev) => { e.picker.useDate = ev.target.checked; osRenderPicker(); });
  on('osPKeyword', 'input', (ev) => { e.picker.keyword = ev.target.value; osRenderPicker(); });

  // 工事セットの入力欄（描き直しが多いので、入力イベントは親でまとめて受ける）
  document.getElementById('osSetList').addEventListener('input', (ev) => {
    const input = ev.target.closest('[data-set-field]');
    if (!input) return;
    e.sets[Number(input.dataset.index)][input.dataset.setField] = input.value;
    osUpdateAmountPreview();
  });
}

/** 「この日の外注費」の表示を更新する（日当方式＝日当、案件別方式＝工事セットの外注費の合計） */
function osUpdateAmountPreview() {
  const e = OutsourceState.editor;
  const el = document.getElementById('osAmountPreview');
  if (!e || !el) return;
  const amount = e.payMode === OS_MODE_DAILY
    ? (osToInt(e.dailyWage) || 0)
    : e.sets.reduce((sum, s) => sum + (osToInt(s.fee) || 0), 0);
  el.textContent = osYen(amount);
}

/** 工事セットの一覧を表示する。外注費の入力欄は、案件別方式のときだけ出す */
function osRenderSetList() {
  const e = OutsourceState.editor;
  const box = document.getElementById('osSetList');
  const perCase = e.payMode === OS_MODE_PER_CASE;
  document.getElementById('osSetCount').textContent = String(e.sets.length);

  if (e.sets.length === 0) {
    box.innerHTML = '<div class="os-empty-small">まだ工事セットが追加されていません（下の「案件を追加」から追加します）</div>';
    osUpdateAmountPreview();
    return;
  }
  box.innerHTML = e.sets.map((s, i) => {
    const rec = osFindRecord(s.no);
    const title = `No.${escapeHtml(s.no)} ${escapeHtml(rec ? rec.案件名 : (s.caseName || ''))}`;
    const sub = rec ? [rec.発注元, rec.現場住所].filter(Boolean).join(' / ') : '';
    return `
    <div class="os-set-card">
      <div class="os-set-head">
        <div class="os-link-main">
          <div class="os-link-title">${title}</div>
          ${sub ? `<div class="os-link-sub">${escapeHtml(sub)}</div>` : ''}
        </div>
        <button type="button" class="os-icon-btn" data-os-action="remove-set" data-index="${i}" aria-label="この工事セットを外す"><span class="material-symbols-outlined">close</span></button>
      </div>
      <div class="os-set-fields">
        <label class="os-set-field os-set-wide">工事内容
          <input type="text" maxlength="100" data-index="${i}" data-set-field="content" value="${escapeAttr(s.content)}" placeholder="例：解体">
        </label>
        <label class="os-set-field">請求金額（円）
          <input type="number" inputmode="numeric" min="0" step="1" data-index="${i}" data-set-field="billing" value="${escapeAttr(s.billing)}">
        </label>
        ${perCase ? `
        <label class="os-set-field">外注費（円）<span class="os-req">必須</span>
          <input type="number" inputmode="numeric" min="0" step="1" data-index="${i}" data-set-field="fee" value="${escapeAttr(s.fee)}">
        </label>` : ''}
      </div>
    </div>`;
  }).join('');
  osUpdateAmountPreview();
}

// ---------------------------------------------------------------------
// 案件の候補（読み込み済みの案件データから、画面上で絞り込む）
// ---------------------------------------------------------------------

/** 条件に合う案件の候補を作る（キーワード、作業日を含む施工期間） */
function osBuildCandidates() {
  const e = OutsourceState.editor;
  const useDate = e.picker.useDate && !!e.date;
  const keyword = normalizeText(e.picker.keyword || ''); // 02_utils.js の正規化（全角半角・大文字小文字をそろえる）
  if (!useDate && keyword === '') return { hasCondition: false, list: [] };

  const list = [];
  (allRecordsCache || []).forEach(rec => {
    if (keyword) {
      const hay = normalizeText([rec.No, rec.案件名, rec.施主名, rec.現場住所, rec.発注元].join(' '));
      if (hay.indexOf(keyword) === -1) return;
    }
    const slots = osGetUsedSlots(rec);
    const matchDate = !!e.date && slots.some(s => s.start && s.start <= e.date && e.date <= (s.end || s.start));
    if (useDate && !matchDate) return;
    list.push({ rec: rec, slots: slots, matchDate: matchDate });
  });

  // 施工期間に作業日を含む案件を上に。同順位は案件No の新しい順
  list.sort((a, b) => (b.matchDate - a.matchDate) || (Number(b.rec.No) - Number(a.rec.No)));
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
    box.innerHTML = '<div class="os-empty-small">作業日を入力するか、キーワードを入力すると案件が表示されます。</div>';
    return;
  }
  if (result.list.length === 0) {
    box.innerHTML = '<div class="os-empty-small">該当する案件がありません。「施工期間」のチェックを外すか、キーワードで探してください。</div>';
    return;
  }

  const shown = result.list.slice(0, OUTSOURCE_MAX_CANDIDATES);
  box.innerHTML = shown.map(c => {
    const periods = c.slots.filter(s => s.start).map(s =>
      osShortDate(s.start) + (s.end && s.end !== s.start ? '〜' + osShortDate(s.end) : '')).join('、');
    const addedCount = e.sets.filter(s => s.no === String(c.rec.No)).length;
    return `
    <div class="os-cand">
      <div class="os-cand-head">
        <div class="os-cand-main">
          <div class="os-cand-title">No.${escapeHtml(c.rec.No)} ${escapeHtml(c.rec.案件名)}<small>${escapeHtml(c.rec.発注元 || '')}</small></div>
          ${periods ? `<div class="os-link-sub">施工予定：${escapeHtml(periods)}</div>` : ''}
        </div>
        ${c.matchDate ? '<span class="os-match">施工期間一致</span>' : ''}
        <button type="button" class="os-add-btn" data-os-action="add-set" data-no="${escapeAttr(c.rec.No)}">${addedCount > 0 ? `追加（追加済${addedCount}）` : '追加'}</button>
      </div>
    </div>`;
  }).join('') + (result.list.length > shown.length
    ? `<div class="os-empty-small">ほかにも ${result.list.length - shown.length} 件あります。キーワードで絞り込んでください。</div>` : '');
}

// ---------------------------------------------------------------------
// 同じ担当者・同じ作業日の既存データ（日当の自動表示・二重登録の防止）
// ---------------------------------------------------------------------

/**
 * 新規登録中に、担当者・作業日が決まったら、同じ組み合わせの既存データを探す。
 *   1件 … その作業日を自動で開き、日当（方式）を表示する。入力中の工事セットは引き継ぐ
 *   複数 … 案内を出して、どれを開くか選んでもらう
 */
async function osCheckDuplicates() {
  const e = OutsourceState.editor;
  if (!e || e.dayId || e.allowDuplicate) return; // 編集中・「別の作業として入力」を選んだ後は、確認しない
  const banner = document.getElementById('osDupBanner');
  if (!e.workerId || !e.date) { e.duplicates = []; if (banner) banner.innerHTML = ''; return; }

  const key = e.workerId + '|' + e.date;
  e.dupKey = key;
  try {
    const res = await Api.outsourceFindDays(e.workerId, e.date);
    if (OutsourceState.editor !== e || e.dupKey !== key || e.dayId) return; // 確認中に状況が変わっていたら捨てる
    e.duplicates = res.days || [];
    if (e.duplicates.length === 1) {
      await osOpenExistingDay(e.duplicates[0].dayId, true);
    } else {
      osRenderDupBanner();
    }
  } catch (err) {
    console.warn('同日データの確認に失敗しました:', err.message); // 保存時にサーバーが確認するため、ここでは止めない
  }
}

/** 同日データの案内を表示する（複数あるときの選択、自動で開いたときの「別の作業として入力」） */
function osRenderDupBanner() {
  const e = OutsourceState.editor;
  const banner = document.getElementById('osDupBanner');
  if (!banner || !e) return;

  // 既存の作業日を自動で開いた直後の案内
  if (e.autoOpened) {
    banner.innerHTML = `
      <div class="os-dup">
        <div class="os-dup-title"><span class="material-symbols-outlined">info</span> 同じ担当者・同じ作業日の記録を開きました</div>
        <div class="os-note">${escapeHtml(e.payMode)}方式の記録です。工事セットを追加して保存してください。</div>
        <button type="button" class="os-dup-btn" data-os-action="separate-new">別の作業（別料金など）として新しく入力する</button>
      </div>`;
    return;
  }

  if (!e.duplicates || e.duplicates.length === 0 || e.dayId) { banner.innerHTML = ''; return; }
  banner.innerHTML = `
    <div class="os-dup">
      <div class="os-dup-title"><span class="material-symbols-outlined">warning</span> 同じ担当者・同じ作業日のデータが既にあります</div>
      ${e.duplicates.map(d => `
        <button type="button" class="os-dup-btn" data-os-action="open-existing" data-day-id="${escapeAttr(d.dayId)}">
          開いて工事セットを追加する：${escapeHtml(d.payMode)}・${osYen(d.amount)}・${escapeHtml(d.payStatus)}・工事セット${d.setCount}件${d.category ? '・' + escapeHtml(d.category) : ''}
        </button>`).join('')}
      <label class="os-check"><input type="checkbox" id="osAllowDup" ${e.allowDuplicate ? 'checked' : ''}> 別の作業（別料金など）として新しく入力する</label>
    </div>`;
  document.getElementById('osAllowDup').addEventListener('change', (ev) => { e.allowDuplicate = ev.target.checked; });
}

/**
 * 既存の作業日を開き、いま画面で入力している工事セットを、その作業日に加える
 *   auto … true のとき、自動で開いた扱い（案内に「別の作業として入力」を出す）
 */
async function osOpenExistingDay(dayId, auto = false) {
  const e = OutsourceState.editor;
  const pending = e.sets.slice();                 // いま入力中の工事セット（既存へ加える）
  const keep = { date: e.date, workerId: e.workerId, category: e.category }; // 「別の作業として入力」で戻すための値
  try {
    const res = await Api.outsourceDayGet(dayId);
    osApplyDayToEditor(e, res.day);
    e.sets = e.sets.concat(pending);
    e.requestId = osNewRequestId();
    e.duplicates = [];
    e.autoOpened = auto ? { pending: pending, keep: keep } : null;
    document.getElementById('osCancelDayBtn').style.display = '';
    document.getElementById('osEditorTitle').textContent = '外注費の編集';
    osRenderEditor();
    showToast(auto ? `同じ日の記録を開きました（${e.payMode}）。` : '既存の作業日を開きました。内容を確認して保存してください。');
  } catch (err) {
    osShowError(err, '既存データを開けませんでした。');
  }
}

/**
 * 自動で開いた既存の記録から離れて、新規入力の状態に戻す。入力中だった工事セットは引き継ぐ
 *   changes … 戻したあとに上書きする値（例：{ date: '2026-12-06' } や { allowDuplicate: true }）
 */
function osLeaveAutoOpened(changes) {
  const e = OutsourceState.editor;
  if (!e || !e.autoOpened) return;
  const info = e.autoOpened;
  const fresh = osNewEditorState();
  fresh.date = info.keep.date;
  fresh.workerId = info.keep.workerId;
  fresh.category = info.keep.category;
  fresh.sets = info.pending;
  Object.assign(fresh, changes);
  OutsourceState.editor = fresh;
  document.getElementById('osCancelDayBtn').style.display = 'none';
  document.getElementById('osEditorTitle').textContent = '外注費の登録';
  osRenderEditor();
  osCheckDuplicates(); // allowDuplicate が true のときは、確認しない
}

/** 自動で開いた記録ではなく、別の作業（別料金など）として新しく入力し直す */
function osStartSeparateNew() {
  osLeaveAutoOpened({ allowDuplicate: true }); // 同じ担当者・同じ日でも、新しい作業として作る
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
  else if (action === 'separate-new') osStartSeparateNew();
  else if (action === 'add-set' && e) {
    e.sets.push(osNewSetFor(btn.dataset.no, e.date));
    osRenderSetList();
    osRenderPicker();
  }
  else if (action === 'remove-set' && e) {
    e.sets.splice(Number(btn.dataset.index), 1);
    osRenderSetList();
    osRenderPicker();
  }
}

/** 入力内容の確認（サーバーでも確認するが、先に分かりやすく知らせる） */
function osValidateEditor(e) {
  if (!e.date) return '作業日を入力してください。';
  if (!e.workerId) return '外注担当者を選択してください。';
  const isDaily = e.payMode === OS_MODE_DAILY;
  if (isDaily && osToInt(e.dailyWage) === null) return '日当は0以上の整数（円）で入力してください。';
  if (e.payStatus === '支払済' && !e.payDate) return '支払済の場合は、支払日を入力してください。';
  if (e.sets.length === 0) return '作業した案件（工事セット）を1件以上追加してください。';
  for (const s of e.sets) {
    if (String(s.billing).trim() !== '' && osToInt(s.billing) === null) return `請求金額は0以上の整数で入力してください（案件No ${s.no}）。`;
    if (!isDaily && osToInt(s.fee) === null) return `外注費を0以上の整数で入力してください（案件No ${s.no}）。`;
  }
  return '';
}

async function osSaveEditor() {
  const e = OutsourceState.editor;
  if (!e || e.saving) return;

  const message = osValidateEditor(e);
  if (message) { Swal.fire({ icon: 'warning', title: '入力を確認してください', text: message }); return; }

  const isDaily = e.payMode === OS_MODE_DAILY;
  const saveBtn = document.getElementById('osSaveBtn');
  e.saving = true;
  saveBtn.disabled = true;
  try {
    const res = await Api.outsourceDaySave({
      dayId: e.dayId || '', date: e.date, category: e.category.trim(), workerId: e.workerId,
      payMode: e.payMode, dailyWage: isDaily ? osToInt(e.dailyWage) : '',   // 方式で使わない側は、空にして送る
      payStatus: e.payStatus, payDate: e.payStatus === '支払済' ? e.payDate : '',
      note: e.note.trim(), requestId: e.requestId,
      sets: e.sets.map(s => ({
        linkId: s.linkId, no: s.no, content: s.content.trim(),
        billing: String(s.billing).trim() === '' ? '' : osToInt(s.billing),
        fee: isDaily ? '' : osToInt(s.fee)
      })),
      allowDuplicate: e.allowDuplicate, expectedUpdatedAt: e.updatedAt
    });

    // サーバーの確認：同じ担当者・同じ作業日が既にある（保存はされていない）
    if (res.needsConfirm) {
      e.duplicates = res.duplicates || [];
      osRenderDupBanner();
      document.getElementById('osEditorBody').scrollTo({ top: 0, behavior: 'smooth' });
      Swal.fire({ icon: 'info', title: '同じ担当者・同じ作業日のデータがあります',
        text: '上の案内から「開いて工事セットを追加」するか、別の作業として入力する場合はチェックを入れて、もう一度保存してください。' });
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

/** 案件カード内の「外注作業」欄を表示する（金額は表示しない） */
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
        ${osShortDate(i.date)} ${escapeHtml(i.workerName)}${i.payStatus === '未払い' ? '<small>未払い</small>' : ''}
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
