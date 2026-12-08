// =====================================================================
// 10_outsource.js ― 外注費管理の画面
// ---------------------------------------------------------------------
// 【目的】外注担当者の外注費を「外注担当者 × 作業日」で管理する画面。
//   外注管理から、工事セット（案件・工事内容・請求金額・外注費）を登録できる。
//   記録は外注管理用シートだけで持つ（案件データ・カレンダーには書かない）。
//
// 【1日分の入力（外注担当者 × 作業日）】
//   日当（1つだけ）＋ 案件ごとのカード。カードの中に、工事セット（工事内容・請求金額・外注費）を最大5件まで持つ。
//   ・日当方式の日 … 日当に含まれる案件は、外注費を空にする。日当とは別に払う分（別料金）は、その案件を「別料金」にして外注費を入力する
//   ・案件別方式の日 … 全ての案件で、工事セットごとに外注費を入力する
//   その日の外注費 ＝ 日当 ＋ 外注費を入力した工事セットの合計
//   ・1つの案件の工事セットは5件まで（6件目を追加しようとすると警告を出す。サーバーも6件以上は保存しない）
//   ・同じ日に同じ案件を、複数のカードに分けることはできない（1案件＝1カード）
//   ・日当方式／案件別方式は、「日当が入っているか」で決まる（報酬方式の列は持たない）
//
// 【工事セットの入力（案件管理側で使っていた入力方式を、外注管理に取り入れたもの）】
//   ・工事内容 … 案件管理と同じマスタのプルダウンから選ぶ（appConfig.workContentList）。
//                マスタに無い既存の値（移行したデータなど）は、そのまま選択肢に残る。新しい工事内容の登録は、案件管理で行う
//   ・請求金額・外注費 … 外注費を入力する案件（案件別方式の全案件、日当方式の「別料金」の案件）だけ入力する（カンマ区切り表示）
//   ・外注費の自動入力 … 請求金額を入力すると、外注費に「請求金額 × 外注費支払率（端数切り捨て）」が入る。変更もできる。
//                        支払率は、GASが返す payRate（案件管理リストタブの「外注費支払率」。未設定なら自動入力しない）
//   ・保存前の確認 … 外注費が標準額と違う工事セットがあれば、確認ダイアログを出す
//
// 【一括登録】
//   新規登録では、外注担当者を複数選べる。選んだ全員に、同じ内容（作業日・日当・案件・工事セット）で登録する。
//   同じ担当者・同じ作業日の記録が既にある人は、既存を書き換えないよう、登録せずにスキップして結果に表示する。
//
// 【読み込みの高速化（メモリ保存）】
//   月別一覧は、読み込んだ月をメモリに保存する（画面を閉じるか、再読み込みするまで）。
//   同じ月を開き直すと、保存済みの内容をすぐ表示し、裏で最新を取得して、変わっていれば表示を更新する。
//   前後の月は、先に読み込んでおく。一覧の行を開くときは、保存済みの内容を使うので、通信を待たない
//   （他の人が先に更新していた場合は、保存時にサーバーが検知して、確認を求める）。
//   担当者の一覧・案件カードの外注作業欄・案件データも、読み込み済みのものを使い回す。
//
// 【処理中の表示】
//   通信中は、画面右上に「くるくる＋メッセージ」を出す。保存・取消は、入力画面全体に処理中の表示を重ねて、二重操作を防ぐ。
//   完了したときは、トースト通知を出す。
//
// 【日当の自動表示（同じ日の記録）】
//   同じ外注担当者・同じ作業日の記録が既にあれば、その1日分を自動で開き、日当（方式）を表示する。
//   入力中の案件は、その1日分に加わる。別料金など日当とは別の分は、「別料金」にした案件として追加する。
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
  maxSets: 5,            // 1つの案件に追加できる工事セットの上限（GASが返す値。初期値は、念のための既定値）
  payRate: null,         // 外注費支払率（例：0.7）。未設定・不正なら null（外注費の自動入力と確認をしない）
  month: '',             // 表示中の月（yyyy-MM）
  monthData: null,       // 月別一覧のGAS応答（days／summary／byWorker／byPayDate）
  filter: { workerId: '', payStatus: '' }, // 一覧の絞り込み（画面上だけで行う）
  linkMap: null,         // 案件No → 外注作業の一覧（案件カード表示用）
  linkMapPromise: null,  // 読み込み中のPromise（二重に読みに行かないため）
  monthCache: {},        // 読み込み済みの月別一覧（"yyyy-MM" → { data, fetchedAt }）。メモリだけに保存する
  monthFetching: {},     // 読み込み中の月（"yyyy-MM" → Promise）。同じ月を二重に読みに行かないため
  busyCount: 0,          // 通信中の処理の数（0のとき、処理中の表示を消す）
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

/**
 * 請求金額（数字だけの文字列）から、外注費の標準額（請求金額 × 外注費支払率、端数切り捨て）を返す。
 * 請求金額が空、または支払率が未設定なら ""。
 * 小数の計算誤差（例：0.7 × 30 が 20.999… になる）で1円少なくならないよう、整数（BigInt）で計算する。
 * 支払率は小数第6位まで有効（0.7 → 700000 / 1000000）。BigInt の割り算は、正の数では切り捨てになる
 */
function osCalcStandardFee(billingDigits) {
  const rate = OutsourceState.payRate;
  if (!billingDigits || rate === null) return '';
  return String(BigInt(billingDigits) * BigInt(Math.round(rate * 1000000)) / 1000000n);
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
// 処理中の表示
// ---------------------------------------------------------------------

/** 画面右上に「くるくる＋メッセージ」を出す。処理が重なっても大丈夫なように、数えている（osBusyEnd と対で使う） */
function osBusyStart(label) {
  osEnsureDom();
  OutsourceState.busyCount += 1;
  document.getElementById('osBusyText').textContent = label || '処理中...';
  document.getElementById('osBusyChip').style.display = 'flex';
}

function osBusyEnd() {
  OutsourceState.busyCount = Math.max(0, OutsourceState.busyCount - 1);
  if (OutsourceState.busyCount === 0) document.getElementById('osBusyChip').style.display = 'none';
}

/** 保存・取消のとき、入力画面全体に処理中の表示を重ねる（待っている間の二重操作を防ぐ） */
function osSetEditorBusy(on, label) {
  const overlay = document.getElementById('osEditorBusy');
  if (!overlay) return;
  document.getElementById('osEditorBusyText').textContent = label || '処理中...';
  overlay.style.display = on ? 'flex' : 'none';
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
        <!-- 保存・取消の処理中に重ねる表示 -->
        <div id="osEditorBusy" class="os-editor-busy" style="display:none;">
          <div class="os-spinner os-spinner-lg"></div>
          <div id="osEditorBusyText">保存中...</div>
        </div>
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
    </div>

    <!-- 通信中の表示（画面右上） -->
    <div id="osBusyChip" class="os-busy-chip" style="display:none;">
      <span class="os-spinner"></span><span id="osBusyText">処理中...</span>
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
  OutsourceState.maxSets = Number(data.maxSets) > 0 ? Number(data.maxSets) : OutsourceState.maxSets;
  OutsourceState.payRate = (typeof data.payRate === 'number' && data.payRate > 0) ? data.payRate : null;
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
    if (!OutsourceState.bootstrapped) {
      osBusyStart('読み込み中...');
      try { await osBootstrap(); } finally { osBusyEnd(); }
    }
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

/** 月別一覧を、サーバーから取得してメモリに保存する（同じ月を取得中なら、その取得を待つ） */
function osFetchMonth(month) {
  if (OutsourceState.monthFetching[month]) return OutsourceState.monthFetching[month];
  const promise = Api.outsourceMonthList(month)
    .then(data => {
      OutsourceState.monthCache[month] = { data: data, fetchedAt: Date.now() };
      return data;
    })
    .finally(() => { delete OutsourceState.monthFetching[month]; });
  OutsourceState.monthFetching[month] = promise;
  return promise;
}

/**
 * 指定した月の一覧・集計を表示する
 *   ・メモリに保存済みなら、すぐ表示し、裏で最新を取得して、変わっていれば表示を更新する
 *   ・未保存なら、「読み込み中」を出して取得する
 */
async function osLoadMonth(month) {
  OutsourceState.month = month;
  document.getElementById('osMonthInput').value = month;
  const cached = OutsourceState.monthCache[month];

  if (cached) {
    OutsourceState.monthData = cached.data;
    osRenderSummary();
    osRenderList();
  } else {
    document.getElementById('osList').innerHTML = '<div class="os-loading"><span class="os-spinner os-spinner-lg"></span><div>読み込み中...</div></div>';
    document.getElementById('osSummary').innerHTML = '';
    document.getElementById('osListInfo').textContent = '';
  }

  osBusyStart(cached ? '最新の情報に更新中...' : '読み込み中...');
  try {
    const fresh = await osFetchMonth(month);
    if (OutsourceState.month !== month) return; // 取得中に別の月へ移動していたら、表示は更新しない（保存はされている）
    if (!cached || JSON.stringify(cached.data) !== JSON.stringify(fresh)) {
      OutsourceState.monthData = fresh;
      osRenderSummary();
      osRenderList();
    }
  } catch (err) {
    if (cached) {
      showToast('最新の情報を取得できませんでした。保存済みの内容を表示しています。');
    } else {
      document.getElementById('osList').innerHTML = '';
      osShowError(err, '一覧の読み込みに失敗しました。');
    }
  } finally {
    osBusyEnd();
  }
  osPrefetchMonths(month);
}

/** 前後の月を、先に読み込んでおく（月の切り替えを速くするため。失敗しても何もしない） */
function osPrefetchMonths(month) {
  [osShiftMonth(month, -1), osShiftMonth(month, 1)].forEach(m => {
    if (OutsourceState.monthCache[m] || OutsourceState.monthFetching[m]) return;
    osFetchMonth(m).catch(() => {});
  });
}

/** メモリに保存済みの月別一覧から、作業日1件を探す（見つからなければ null）。編集画面を、通信なしで開くために使う */
function osFindCachedDay(dayKey) {
  const months = Object.keys(OutsourceState.monthCache);
  for (const m of months) {
    const day = OutsourceState.monthCache[m].data.days.find(d => d.dayKey === dayKey);
    if (day) return JSON.parse(JSON.stringify(day)); // 保存内容を書き換えないよう、複製して渡す
  }
  return null;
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
        <div><span>日当</span><b>${osYen(s.dailyTotal)}</b></div>
        <div><span>外注費（案件別・別料金）</span><b>${osYen(s.perCaseTotal)}</b></div>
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
    const caseHtml = d.cases.map(c => {
      const feeSum = c.sets.reduce((sum, s) => sum + (s.fee || 0), 0);
      const contents = c.sets.map(s => s.content).filter(Boolean).join('／');
      return `<span class="os-case-chip ${c.valid ? '' : 'os-case-invalid'}">No.${escapeHtml(c.no)} ${escapeHtml(c.caseName)}${contents ? '・' + escapeHtml(contents) : ''}${c.separate ? '・' + osYen(feeSum) : ''}${c.valid ? '' : '（案件無効）'}</span>`;
    }).join('');
    return `
    <button type="button" class="os-day-card" data-os-action="edit" data-day-key="${escapeAttr(d.dayKey)}">
      <div class="os-day-top">
        <span class="os-day-date">${osShortDate(d.date)}</span>
        <span class="os-day-worker">${escapeHtml(d.workerName)}</span>
        <span class="os-day-fee">${osYen(d.amount)}</span>
      </div>
      <div class="os-day-mid">
        <span class="os-badge os-badge-mode">${escapeHtml(d.payMode)}${d.hasSeparateFee ? '＋別料金' : ''}</span>
        <span class="os-badge ${paid ? 'os-badge-paid' : 'os-badge-unpaid'}">${escapeHtml(d.payStatus)}${paid && d.payDate ? ' ' + osShortDate(d.payDate) : ''}</span>
        ${d.allCasesInvalid ? '<span class="os-badge os-badge-invalid">案件無効</span>' : ''}
        ${d.dailyConflict ? '<span class="os-badge os-badge-invalid">日当が重複</span>' : ''}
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
  else if (action === 'edit') openOutsourceEditor(btn.dataset.dayKey);
  else if (action === 'prev-month') osLoadMonth(osShiftMonth(OutsourceState.month, -1));
  else if (action === 'next-month') osLoadMonth(osShiftMonth(OutsourceState.month, 1));
  else if (action === 'this-month') osLoadMonth(osToday().slice(0, 7));
}

// =====================================================================
// ② 入力・編集画面
// =====================================================================

// =====================================================================
// ② 入力・編集画面
// =====================================================================
// 【データの形】
//   1日分（担当者＋作業日）＝ 日当（1つだけ）＋ 案件ごとのカード。カードの中に、工事セットを最大5件持つ。
//   ・日当方式の日：カードごとに「別料金（外注費を別に入力する）」を選べる。選ばないカードは「日当に含む」
//   ・案件別方式の日：全てのカードで、工事セットごとに外注費が必要（別料金扱い）
//   ・工事セットが6件以上になる登録はできない（追加しようとすると警告を出し、サーバーも保存を拒否する）

/** 既存の1日分の編集か（開いた時点の「担当者＋作業日」を持っていれば、編集） */
function osIsEdit(e) {
  return !!e.original;
}

/** 1日分のキー（"作業日|担当者ID"）を、作業日と担当者IDに分ける */
function osSplitDayKey(dayKey) {
  const i = String(dayKey).indexOf('|');
  return { date: String(dayKey).slice(0, i), workerId: String(dayKey).slice(i + 1) };
}

/** 入力・編集画面の、新規登録の初期状態を作る */
function osNewEditorState() {
  return {
    original: null,            // 編集のとき：開いた時点の { workerId, date }（担当者や作業日を変えても、元の行を特定するため）
    updatedAt: '', requestId: osNewRequestId(),
    date: osToday(),
    workerId: '',              // 担当者（編集・1人だけ選んだとき）
    workerIds: [],             // 担当者（新規登録で選んだ人たち。2人以上なら一括登録）
    bulkDuplicates: [],        // 一括登録で、同じ作業日の記録が既にある人（[{ workerId, name }]）
    payMode: OS_MODE_DAILY, dailyWage: '', payStatus: '未払い', payDate: '', note: '',
    cases: [],                 // 案件ごとのカード：[{ rowId, no, caseName, separate, sets: [{ content, billing, fee }], orig }]
    hiddenInvalidCount: 0, allCasesInvalid: false, dailyConflict: false,
    autoOpened: null,          // 既存の1日分を自動で開いたときの情報（担当者・作業日を変えたとき、新規入力に戻すために使う）
    picker: { useDate: true, keyword: '' },
    saving: false
  };
}

/**
 * 入力・編集画面を開く
 *   dayKey … 編集する1日分のキー（"作業日|担当者ID"）。null なら新規登録
 *   options.presetCaseNo … 案件カードから開いたときの案件No（その案件のカードを最初から追加する）
 * 一覧で読み込み済みの1日分は、メモリの内容で開く（通信を待たない）。見つからないときだけ、サーバーから取得する
 */
async function openOutsourceEditor(dayKey, options = {}) {
  osEnsureDom();
  const cachedDay = dayKey ? osFindCachedDay(dayKey) : null;
  const needsNetwork = !OutsourceState.bootstrapped || (!!dayKey && !cachedDay);
  if (needsNetwork) osBusyStart('読み込み中...');
  try {
    await osBootstrap();

    // 案件データがまだ読み込み中なら待つ（案件の候補・初期値の提案に使うため）
    if (!allRecordsCache && recordsLoadingPromise) await recordsLoadingPromise;

    const editor = osNewEditorState();
    if (dayKey) {
      let day = cachedDay;
      if (!day) {
        const k = osSplitDayKey(dayKey);
        day = (await Api.outsourceDayGet(k.workerId, k.date)).day;
      }
      osApplyDayToEditor(editor, day);
    } else if (options.presetCaseNo) {
      osApplyCasePreset(editor, options.presetCaseNo);
    }

    OutsourceState.editor = editor;
    osRenderEditor();
    document.getElementById('osEditor').style.display = 'flex';
    osUpdateBodyClass();
    document.getElementById('osCancelDayBtn').style.display = osIsEdit(editor) ? '' : 'none';
    if (!osIsEdit(editor)) osCheckDuplicates();
  } catch (err) {
    osShowError(err, '画面を開けませんでした。');
  } finally {
    if (needsNetwork) osBusyEnd();
  }
}

/** GASから届いた「案件の行」1件を、案件カードの状態にする */
function osCaseFromView(c) {
  const sets = c.sets.map(s => ({
    content: s.content,
    billing: s.billing === null ? '' : String(s.billing),
    fee: s.fee === null ? '' : String(s.fee)
  }));
  // orig：開いた時点の金額。保存前の「外注費の確認」を、金額を変更した工事セットだけにするために使う
  return { rowId: c.rowId, no: String(c.no), caseName: c.caseName, separate: !!c.separate, sets: sets,
           orig: sets.map(s => ({ billing: s.billing, fee: s.fee })) };
}

/** GASから届いた1日分を、編集画面の状態に反映する */
function osApplyDayToEditor(editor, day) {
  editor.original = { workerId: day.workerId, date: day.date };
  editor.updatedAt = day.updatedAt;
  editor.date = day.date;
  editor.workerId = day.workerId;
  editor.workerIds = [day.workerId];
  editor.payMode = day.payMode;
  editor.dailyWage = day.dailyWage === null ? '' : String(day.dailyWage);
  editor.payStatus = day.payStatus;
  editor.payDate = day.payDate;
  editor.note = day.note;
  editor.hiddenInvalidCount = day.hiddenInvalidCount || 0;
  editor.allCasesInvalid = !!day.allCasesInvalid;
  editor.dailyConflict = !!day.dailyConflict;
  // 「案件無効」の支払済は、無効な案件も表示されるが、保存内容には含めない（無効案件の行はサーバーが残す）
  editor.cases = day.cases.filter(c => c.valid).map(osCaseFromView);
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

/** 案件のカード（新規）を1つつくる。工事セットは1件から始める。別料金にするかは、報酬方式で決まる（案件別は全て別料金） */
function osNewCaseFor(no, date) {
  const record = osFindRecord(no);
  return { rowId: '', no: String(no), caseName: record ? record.案件名 : '', separate: false, orig: null,
           sets: [{ content: record ? osSuggestContent(record, date) : '', billing: '', fee: '' }] };
}

/** 案件カードから開いたとき：その案件のカードを最初から追加し、分かる範囲で作業日を提案する */
function osApplyCasePreset(editor, no) {
  const record = osFindRecord(no);
  if (!record) return;
  const slots = osGetUsedSlots(record);
  // 案件の施工枠が1つだけで日付が入っていれば、その日を作業日の初期値にする（変更できる）
  if (slots.length === 1 && slots[0].start) editor.date = slots[0].start;
  editor.cases.push(osNewCaseFor(no, editor.date));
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
      ${osRenderWorkerField(e, workerOptions, extraWorkerOption)}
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

    <div class="os-section-title"><span class="material-symbols-outlined">assignment</span> 作業した案件（<span id="osCaseCount">0</span>件）</div>
    <div class="os-note">日当方式では、日当に含まれる案件の外注費は空欄のままにします。日当とは別に払う分は、その案件を「別料金」にして外注費を入力します。案件別方式では、全ての工事セットに外注費が必要です。工事セットは、1つの案件に${OutsourceState.maxSets}件まで追加できます。</div>
    ${OutsourceState.payRate !== null ? `<div class="os-note">外注費を入力する案件では、請求金額を入力すると外注費に「請求金額 × ${OutsourceState.payRate}（端数切り捨て）」が自動入力されます（変更できます）。</div>` : ''}
    ${e.hiddenInvalidCount > 0 ? `<div class="os-note">※ 削除された案件の行が ${e.hiddenInvalidCount} 件あります（表示されません。保存しても残ります）。</div>` : ''}
    ${e.allCasesInvalid ? '<div class="os-note os-note-warn">※ 案件がすべて削除されています。内容の確認のみ行えます。</div>' : ''}
    ${e.dailyConflict ? '<div class="os-note os-note-warn">※ 日当が複数の行に入っています（集計では1回だけ数えます）。保存すると、最初の行だけに整理されます。</div>' : ''}
    <div id="osCaseList"></div>

    <div class="os-picker">
      <div class="os-picker-title">案件を追加</div>
      <div class="os-picker-filters">
        <label class="os-check"><input type="checkbox" id="osPUseDate" ${e.picker.useDate ? 'checked' : ''}> 作業日を含む施工期間の案件だけ</label>
      </div>
      <input type="text" id="osPKeyword" value="${escapeAttr(e.picker.keyword)}" placeholder="キーワード（No、案件名、施主名、住所、発注元）">
      <div id="osPickerResult"></div>
    </div>`;

  osBindEditorInputs();
  osRenderCaseList();
  osRenderPicker();
  osRenderDupBanner(); // 同じ担当者・同じ作業日の既存データがあれば、案内を出す
  osUpdateWorkerCount();
  osUpdateEditorTitle();
}

/**
 * 担当者の入力欄のHTML
 *   新規登録 … チェックボックス（複数選択可。2人以上なら、同じ内容で一括登録する）
 *   編集     … プルダウン（1人だけ。既存の1日分の担当者を変えるとき用）
 */
function osRenderWorkerField(e, workerOptions, extraWorkerOption) {
  if (osIsEdit(e)) {
    return `
      <div class="form-group">
        <label>外注担当者 <span class="os-req">必須</span></label>
        <select id="osFWorker"><option value="">選択してください</option>${workerOptions}${extraWorkerOption}</select>
      </div>`;
  }
  const checks = OutsourceState.workers.map(w => `
      <label class="os-chip-check">
        <input type="checkbox" value="${escapeAttr(w.id)}" ${e.workerIds.indexOf(w.id) !== -1 ? 'checked' : ''}>
        <span>${escapeHtml(w.name)}</span>
      </label>`).join('');
  return `
      <div class="form-group os-wide">
        <label>外注担当者（複数選択可） <span class="os-req">必須</span></label>
        <div class="os-worker-tools">
          <button type="button" class="os-mini-btn" data-os-action="workers-all">全員を選択</button>
          <button type="button" class="os-mini-btn" data-os-action="workers-none">選択を解除</button>
          <span class="os-note" id="osWorkerCount"></span>
        </div>
        <div class="os-worker-grid" id="osWorkerChecks">${checks || '<span class="os-empty-small">外注担当者がいません</span>'}</div>
      </div>`;
}

/** 選んでいる担当者の人数の表示を更新する */
function osUpdateWorkerCount() {
  const e = OutsourceState.editor;
  const el = document.getElementById('osWorkerCount');
  if (!e || !el) return;
  const n = e.workerIds.length;
  el.textContent = n >= 2 ? `${n}人に、同じ内容で一括登録します` : (n === 1 ? '1人' : '未選択');
}

/** 入力画面のタイトルを、状況に合わせて更新する */
function osUpdateEditorTitle() {
  const e = OutsourceState.editor;
  const el = document.getElementById('osEditorTitle');
  if (!e || !el) return;
  if (osIsEdit(e)) el.textContent = '外注費の編集';
  else if (e.workerIds.length >= 2) el.textContent = `外注費の一括登録（${e.workerIds.length}人）`;
  else el.textContent = '外注費の登録';
}

/** 新規登録で、担当者のチェックが変わったとき */
function osOnWorkersChanged(ids) {
  const e = OutsourceState.editor;
  if (!e || osIsEdit(e)) return;
  e.workerIds = ids;
  e.workerId = ids.length === 1 ? ids[0] : ''; // 1人のときは、同じ日の記録があれば自動で開く
  e.bulkDuplicates = [];
  osUpdateWorkerCount();
  osUpdateEditorTitle();
  osCheckDuplicates();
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
  // 編集画面の担当者（プルダウン）
  const workerSelect = document.getElementById('osFWorker');
  if (workerSelect) {
    workerSelect.addEventListener('change', (ev) => {
      const v = ev.target.value;
      if (e.autoOpened) { osLeaveAutoOpened({ workerId: v, workerIds: v ? [v] : [] }); return; }
      e.workerId = v;
      e.workerIds = v ? [v] : [];
    });
  }
  // 新規登録の担当者（チェックボックス）
  const workerChecks = document.getElementById('osWorkerChecks');
  if (workerChecks) {
    workerChecks.addEventListener('change', () => {
      osOnWorkersChanged([...workerChecks.querySelectorAll('input[type="checkbox"]:checked')].map(i => i.value));
    });
  }
  on('osFWage', 'input', (ev) => { e.dailyWage = ev.target.value; osUpdateAmountPreview(); });
  on('osFNote', 'input', (ev) => { e.note = ev.target.value; });
  on('osFPayDate', 'change', (ev) => { e.payDate = ev.target.value; });
  on('osFMode', 'change', (ev) => {
    e.payMode = ev.target.value;
    document.getElementById('osFWageGroup').style.display = e.payMode === OS_MODE_DAILY ? '' : 'none';
    // 日当方式に切り替えたとき、外注費を入力していない案件は「日当に含む」にする（入力済みの案件は、別料金のまま）
    if (e.payMode === OS_MODE_DAILY) e.cases.forEach(c => { c.separate = c.sets.some(s => s.fee !== ''); });
    osRenderCaseList();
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

  // 案件カードの入力欄（描き直しが多いので、入力イベントは親でまとめて受ける）
  const caseList = document.getElementById('osCaseList');
  const onSetInput = (ev) => {
    const input = ev.target.closest('[data-set-field]');
    if (!input) return;
    const set = e.cases[Number(input.dataset.caseIndex)].sets[Number(input.dataset.setIndex)];
    const field = input.dataset.setField;
    if (field === 'billing' || field === 'fee') {
      // 金額はカンマ区切りで表示し、状態には数字だけの文字列を持つ（案件管理の入力と同じ。parseMoney 等は 07_record_form.js）
      formatMoneyInput(input);
      set[field] = parseMoney(input.value);
      if (field === 'billing' && OutsourceState.payRate !== null) {
        // 請求金額を入力（変更）するたびに、外注費を「請求金額 × 外注費支払率」で自動入力（上書き）する。外注費は、その後に自由に変更できる
        set.fee = osCalcStandardFee(set.billing);
        const feeInput = caseList.querySelector(`[data-set-field="fee"][data-case-index="${input.dataset.caseIndex}"][data-set-index="${input.dataset.setIndex}"]`);
        if (feeInput) feeInput.value = formatMoney(set.fee);
      }
    } else {
      set[field] = input.value;
    }
    osUpdateAmountPreview();
  };
  caseList.addEventListener('input', onSetInput);
  caseList.addEventListener('change', (ev) => {
    if (ev.target.tagName === 'SELECT') onSetInput(ev); // プルダウンは、環境により change だけが来ることがある
    // 「別料金」のチェック：外注費の入力欄を出し入れする
    const sep = ev.target.closest('[data-case-separate]');
    if (sep) {
      e.cases[Number(sep.dataset.caseIndex)].separate = sep.checked;
      osRenderCaseList();
    }
  });
}

/** 案件カードで、外注費（と請求金額）を入力するか（案件別方式は全て。日当方式は「別料金」にした案件だけ） */
function osCaseHasFee(e, c) {
  return e.payMode === OS_MODE_PER_CASE || c.separate;
}

/** 「この日の外注費」の表示を更新する（日当 ＋ 外注費を入力する案件の外注費の合計） */
function osUpdateAmountPreview() {
  const e = OutsourceState.editor;
  const el = document.getElementById('osAmountPreview');
  if (!e || !el) return;
  const daily = e.payMode === OS_MODE_DAILY ? (osToInt(e.dailyWage) || 0) : 0;
  const fees = e.cases.reduce((sum, c) => sum + (osCaseHasFee(e, c) ? c.sets.reduce((s, x) => s + (osToInt(x.fee) || 0), 0) : 0), 0);
  el.textContent = osYen(daily + fees);
}

/**
 * 案件カードの一覧を表示する
 *   ・各カードに、工事セットを最大5件まで持てる（工事内容は、案件管理と同じプルダウン）
 *   ・日当方式のカードには、「別料金」のチェックを出す。チェックした案件だけ、請求金額・外注費を入力する
 */
function osRenderCaseList() {
  const e = OutsourceState.editor;
  const box = document.getElementById('osCaseList');
  const isDaily = e.payMode === OS_MODE_DAILY;
  const max = OutsourceState.maxSets;
  document.getElementById('osCaseCount').textContent = String(e.cases.length);

  if (e.cases.length === 0) {
    box.innerHTML = '<div class="os-empty-small">まだ案件が追加されていません（下の「案件を追加」から追加します）</div>';
    osUpdateAmountPreview();
    return;
  }
  const contentList = (typeof appConfig !== 'undefined' && appConfig && appConfig.workContentList) || [];
  box.innerHTML = e.cases.map((c, ci) => {
    const rec = osFindRecord(c.no);
    const title = `No.${escapeHtml(c.no)} ${escapeHtml(rec ? rec.案件名 : (c.caseName || ''))}`;
    const sub = rec ? [rec.発注元, rec.現場住所].filter(Boolean).join(' / ') : '';
    const hasFee = osCaseHasFee(e, c);
    const moneyAttrs = `type="text" inputmode="numeric" autocomplete="off" data-case-index="${ci}" style="width:100%; text-align:right;"`;
    const setLines = c.sets.map((s, si) => `
        <div class="os-set-line">
          <div class="os-set-fields">
            <label class="os-set-field os-set-wide">
              <span class="os-field-label">工事内容${c.sets.length > 1 ? `（${si + 1}）` : ''}</span>
              <select data-case-index="${ci}" data-set-index="${si}" data-set-field="content" style="width:100%;">${buildOptionsHtml(contentList, { currentVal: s.content })}</select>
            </label>
            ${hasFee ? `
            <label class="os-set-field">
              <span class="os-field-label">請求金額（円）</span>
              <input ${moneyAttrs} data-set-index="${si}" data-set-field="billing" value="${escapeAttr(formatMoney(s.billing))}" placeholder="例：120,000">
            </label>
            <label class="os-set-field">
              <span class="os-field-label"><span>外注費（円）</span><span class="os-req">必須</span></span>
              <input ${moneyAttrs} data-set-index="${si}" data-set-field="fee" value="${escapeAttr(formatMoney(s.fee))}" placeholder="例：84,000">
            </label>` : ''}
          </div>
          ${c.sets.length > 1 ? `<button type="button" class="os-icon-btn os-set-remove" data-os-action="remove-set" data-case-index="${ci}" data-set-index="${si}" aria-label="この工事セットを外す"><span class="material-symbols-outlined">close</span></button>` : ''}
        </div>`).join('');
    return `
    <div class="os-set-card">
      <div class="os-set-head">
        <div class="os-link-main">
          <div class="os-link-title">${title}</div>
          ${sub ? `<div class="os-link-sub">${escapeHtml(sub)}</div>` : ''}
        </div>
        <button type="button" class="os-icon-btn" data-os-action="remove-case" data-case-index="${ci}" aria-label="この案件を外す"><span class="material-symbols-outlined">close</span></button>
      </div>
      ${isDaily ? `
      <label class="os-check os-sep-toggle">
        <input type="checkbox" data-case-separate data-case-index="${ci}" ${c.separate ? 'checked' : ''}>
        <span>別料金（日当とは別に、外注費を入力する）</span>
      </label>
      ${c.separate ? '' : '<div class="os-note">この案件は日当に含まれます（外注費は入力しません）。</div>'}` : ''}
      ${setLines}
      <button type="button" class="os-mini-btn os-add-set" data-os-action="add-set" data-case-index="${ci}">＋ 工事セットを追加（${c.sets.length}/${max}）</button>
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
    const added = e.cases.some(x => x.no === String(c.rec.No)); // 同じ案件は1つのカードにまとめる（工事セットは、カードの中に追加する）
    return `
    <div class="os-cand">
      <div class="os-cand-head">
        <div class="os-cand-main">
          <div class="os-cand-title">No.${escapeHtml(c.rec.No)} ${escapeHtml(c.rec.案件名)}<small>${escapeHtml(c.rec.発注元 || '')}</small></div>
          ${periods ? `<div class="os-link-sub">施工予定：${escapeHtml(periods)}</div>` : ''}
        </div>
        ${c.matchDate ? '<span class="os-match">施工期間一致</span>' : ''}
        <button type="button" class="os-add-btn" ${added ? 'disabled' : ''} data-os-action="add-case" data-no="${escapeAttr(c.rec.No)}">${added ? '追加済' : '追加'}</button>
      </div>
    </div>`;
  }).join('') + (result.list.length > shown.length
    ? `<div class="os-empty-small">ほかにも ${result.list.length - shown.length} 件あります。キーワードで絞り込んでください。</div>` : '');
}

// ---------------------------------------------------------------------
// 同じ担当者・同じ作業日の既存データ（自動で開く・二重登録の防止）
// ---------------------------------------------------------------------

/**
 * 新規登録中に、担当者・作業日が決まったら、同じ組み合わせの既存データを探す。
 *   1人で既存あり … その1日分を自動で開き、日当（方式）を表示する。入力中の案件は引き継ぐ
 *   2人以上       … 一括登録。同じ日の記録がある人を案内する（その人は一括登録の対象外になる）
 */
async function osCheckDuplicates() {
  const e = OutsourceState.editor;
  if (!e || osIsEdit(e)) return; // 編集中は確認しない
  const ids = e.workerIds || [];
  if (ids.length === 0 || !e.date) { e.bulkDuplicates = []; osRenderDupBanner(); return; }
  if (ids.length >= 2) { await osCheckBulkDuplicates(); return; }

  e.bulkDuplicates = [];
  const key = ids[0] + '|' + e.date;
  e.dupKey = key;
  osBusyStart('同じ日の記録を確認中...');
  try {
    const res = await Api.outsourceFindDays(ids[0], e.date);
    if (OutsourceState.editor !== e || e.dupKey !== key || osIsEdit(e)) return; // 確認中に状況が変わっていたら捨てる
    if ((res.days || []).length > 0) await osOpenExistingDay(res.days[0].dayKey, true);
  } catch (err) {
    console.warn('同日データの確認に失敗しました:', err.message); // 保存時にサーバーが確認するため、ここでは止めない
  } finally {
    osBusyEnd();
  }
}

/** 一括登録：選んだ担当者のうち、同じ作業日の記録が既にある人を調べて、案内に出す */
async function osCheckBulkDuplicates() {
  const e = OutsourceState.editor;
  const ids = e.workerIds.slice();
  const key = ids.join(',') + '|' + e.date;
  e.dupKey = key;
  osBusyStart('同じ日の記録を確認中...');
  try {
    const res = await Api.outsourceFindDaysBulk(ids, e.date);
    if (OutsourceState.editor !== e || e.dupKey !== key || osIsEdit(e)) return;
    const byWorker = res.byWorker || {};
    e.bulkDuplicates = ids.filter(id => (byWorker[id] || []).length > 0).map(id => {
      const w = OutsourceState.workers.find(x => x.id === id);
      return { workerId: id, name: w ? w.name : id };
    });
    osRenderDupBanner();
  } catch (err) {
    console.warn('同日データの確認に失敗しました:', err.message); // 保存時にサーバーが確認する（既存の人は登録されずスキップされる）
  } finally {
    osBusyEnd();
  }
}

/** 同日データの案内を表示する（自動で開いたとき、一括登録での重複） */
function osRenderDupBanner() {
  const e = OutsourceState.editor;
  const banner = document.getElementById('osDupBanner');
  if (!banner || !e) return;

  // 既存の1日分を自動で開いた直後の案内
  if (e.autoOpened) {
    banner.innerHTML = `
      <div class="os-dup">
        <div class="os-dup-title"><span class="material-symbols-outlined">info</span> 同じ担当者・同じ作業日の記録を開きました</div>
        <div class="os-note">${escapeHtml(e.payMode)}方式の記録です。案件を追加して保存してください。日当とは別の料金は、その案件を「別料金」にして外注費を入力します。</div>
      </div>`;
    return;
  }

  // 一括登録：同じ作業日の記録が既にある人
  if (!osIsEdit(e) && e.workerIds.length >= 2 && e.bulkDuplicates && e.bulkDuplicates.length > 0) {
    banner.innerHTML = `
      <div class="os-dup">
        <div class="os-dup-title"><span class="material-symbols-outlined">warning</span> 同じ作業日の記録が既にある人がいます</div>
        <div class="os-note">${e.bulkDuplicates.map(d => escapeHtml(d.name)).join('、')}<br>
          一括登録では、この人たちは登録されません（既存の記録は変更しません）。個別に開いて、案件を追加してください。</div>
      </div>`;
    return;
  }
  banner.innerHTML = '';
}

/**
 * 既存の1日分を開き、いま画面で入力している案件を、その1日分に加える
 *   ・同じ案件が既にあれば、その案件のカードへ工事セットを足す（5件まで）
 *   auto … true のとき、自動で開いた扱い（案内を出す）
 */
async function osOpenExistingDay(dayKey, auto = false) {
  const e = OutsourceState.editor;
  const pending = e.cases.slice();                 // いま入力中の案件（既存へ加える）
  const keep = { date: e.date, workerId: e.workerId, workerIds: (e.workerIds || []).slice() }; // 担当者・作業日を変えたとき、戻すための値
  try {
    const k = osSplitDayKey(dayKey);
    const res = await Api.outsourceDayGet(k.workerId, k.date);
    osApplyDayToEditor(e, res.day);

    let overflow = false;
    pending.forEach(p => {
      const ex = e.cases.find(c => c.no === p.no);
      if (!ex) { e.cases.push(p); return; }
      p.sets.forEach(s => {
        if (ex.sets.length < OutsourceState.maxSets) ex.sets.push(s); else overflow = true;
      });
    });
    e.requestId = osNewRequestId();
    e.autoOpened = auto ? { pending: pending, keep: keep } : null;
    document.getElementById('osCancelDayBtn').style.display = '';
    osRenderEditor();
    showToast(auto ? `同じ日の記録を開きました（${e.payMode}）。` : '既存の記録を開きました。内容を確認して保存してください。');
    if (overflow) {
      Swal.fire({ icon: 'warning', title: '工事セットを追加できませんでした',
        text: `1つの案件の工事セットは${OutsourceState.maxSets}件までです。入力中の一部の工事セットは、追加されていません。` });
    }
  } catch (err) {
    osShowError(err, '既存データを開けませんでした。');
  }
}

/**
 * 自動で開いた既存の記録から離れて、新規入力の状態に戻す。入力中だった案件は引き継ぐ
 *   changes … 戻したあとに上書きする値（例：{ date: '2026-12-06' }）
 */
function osLeaveAutoOpened(changes) {
  const e = OutsourceState.editor;
  if (!e || !e.autoOpened) return;
  const info = e.autoOpened;
  const fresh = osNewEditorState();
  fresh.date = info.keep.date;
  fresh.workerId = info.keep.workerId;
  fresh.workerIds = (info.keep.workerIds || []).slice();
  fresh.cases = info.pending;
  Object.assign(fresh, changes);
  OutsourceState.editor = fresh;
  document.getElementById('osCancelDayBtn').style.display = 'none';
  osRenderEditor();
  osCheckDuplicates();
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
  else if (action === 'workers-all' && e) osSetAllWorkers(true);
  else if (action === 'workers-none' && e) osSetAllWorkers(false);
  else if (action === 'add-case' && e) {
    if (e.cases.some(c => c.no === String(btn.dataset.no))) return; // 同じ案件は1つのカードにまとめる
    e.cases.push(osNewCaseFor(btn.dataset.no, e.date));
    osRenderCaseList();
    osRenderPicker();
  }
  else if (action === 'remove-case' && e) {
    e.cases.splice(Number(btn.dataset.caseIndex), 1);
    osRenderCaseList();
    osRenderPicker();
  }
  else if (action === 'add-set' && e) {
    const c = e.cases[Number(btn.dataset.caseIndex)];
    // 1つの案件の工事セットは、5件まで。6件目を追加しようとしたら、警告を出して知らせる（サーバーも6件以上は保存しない）
    if (c.sets.length >= OutsourceState.maxSets) {
      Swal.fire({ icon: 'warning', title: `工事セットは${OutsourceState.maxSets}件までです`,
        text: `1つの案件に追加できる工事セットは${OutsourceState.maxSets}件までです。これ以上は追加できません。` });
      return;
    }
    c.sets.push({ content: '', billing: '', fee: '' });
    osRenderCaseList();
  }
  else if (action === 'remove-set' && e) {
    const c = e.cases[Number(btn.dataset.caseIndex)];
    if (c.sets.length > 1) c.sets.splice(Number(btn.dataset.setIndex), 1);
    osRenderCaseList();
  }
}

/**
 * 外注費が「標準額（請求金額 × 外注費支払率、端数切り捨て）」と異なる工事セットがあれば、保存前に確認する
 *   ・外注費を入力する案件のみ。支払率が未設定なら、確認しない
 *   ・編集では、開いた後に金額を変更した工事セットだけが対象（変更していないものは、確認しない）
 *   戻り値：保存してよければ true、入力に戻るなら false
 */
async function osConfirmFeeMismatch(e) {
  if (OutsourceState.payRate === null) return true;

  const mismatches = [];
  e.cases.filter(c => osCaseHasFee(e, c)).forEach(c => {
    c.sets.forEach((s, si) => {
      const o = c.orig && c.orig[si];
      if (o && o.billing === s.billing && o.fee === s.fee) return; // 変更していない
      const expected = osCalcStandardFee(s.billing);
      if (s.fee !== expected) mismatches.push({ c: c, s: s, expected: expected });
    });
  });
  if (mismatches.length === 0) return true;

  const yen = (digits) => digits === '' ? '（空欄）' : `${formatMoney(digits)}円`;
  const listHtml = mismatches.map(m => `
    <li style="margin-bottom:6px;">
      <strong>No.${escapeHtml(m.c.no)} ${escapeHtml(m.c.caseName || '')}</strong>${m.s.content ? '（' + escapeHtml(m.s.content) + '）' : ''}：請求金額 ${yen(m.s.billing)}<br>
      標準額 ${yen(m.expected)} ／ 入力中の外注費 <strong>${yen(m.s.fee)}</strong>
    </li>`).join('');

  const result = await Swal.fire({
    icon: 'warning',
    title: '外注費を確認してください',
    html: `<div style="text-align:left; font-size:15px;">
             外注費が「請求金額 × ${OutsourceState.payRate}（端数切り捨て）」と異なる工事セットがあります。
             <ul style="padding-left:20px; margin:10px 0;">${listHtml}</ul>
             このまま保存しますか？
           </div>`,
    showCancelButton: true, confirmButtonText: 'このまま保存', cancelButtonText: '入力に戻る', confirmButtonColor: '#2ecc71'
  });
  return result.isConfirmed;
}

/** 担当者のチェックを、全員／全解除にする（新規登録） */
function osSetAllWorkers(checked) {
  const box = document.getElementById('osWorkerChecks');
  if (!box) return;
  box.querySelectorAll('input[type="checkbox"]').forEach(i => { i.checked = checked; });
  osOnWorkersChanged(checked ? OutsourceState.workers.map(w => w.id) : []);
}

/** 入力内容の確認（サーバーでも確認するが、先に分かりやすく知らせる） */
function osValidateEditor(e) {
  if (!e.date) return '作業日を入力してください。';
  const hasWorker = osIsEdit(e) ? !!e.workerId : e.workerIds.length > 0;
  if (!hasWorker) return '外注担当者を選択してください。';
  const isDaily = e.payMode === OS_MODE_DAILY;
  if (isDaily && osToInt(e.dailyWage) === null) return '日当は0以上の整数（円）で入力してください。';
  if (e.payStatus === '支払済' && !e.payDate) return '支払済の場合は、支払日を入力してください。';
  if (e.cases.length === 0) return '作業した案件を1件以上追加してください。';
  for (const c of e.cases) {
    if (c.sets.length === 0 || c.sets.length > OutsourceState.maxSets) return `工事セットは1〜${OutsourceState.maxSets}件にしてください（案件No ${c.no}）。`;
    if (!osCaseHasFee(e, c)) continue;
    for (const s of c.sets) {
      if (String(s.billing).trim() !== '' && osToInt(s.billing) === null) return `請求金額は0以上の整数で入力してください（案件No ${c.no}）。`;
      if (osToInt(s.fee) === null) return `外注費を入力してください（案件No ${c.no}）。日当に含める案件は、「別料金」のチェックを外してください。`;
    }
  }
  return '';
}

async function osSaveEditor() {
  const e = OutsourceState.editor;
  if (!e || e.saving) return;

  const message = osValidateEditor(e);
  if (message) { Swal.fire({ icon: 'warning', title: '入力を確認してください', text: message }); return; }

  // 外注費が標準額と違う工事セットがあれば、確認する
  if (!(await osConfirmFeeMismatch(e))) return;

  // 複数の担当者への一括登録は、取り消しにくいので、保存の前に確認する
  const isBulk = !osIsEdit(e) && e.workerIds.length >= 2;
  if (isBulk) {
    const names = e.workerIds.map(id => (OutsourceState.workers.find(w => w.id === id) || { name: id }).name);
    const ok = await Swal.fire({
      icon: 'question', title: `${names.length}人に、同じ内容で登録します`,
      html: `<div style="text-align:left; font-size:14px;">${names.map(escapeHtml).join('、')}</div>
             <div style="margin-top:10px; font-size:14px;">作業日：${escapeHtml(osShortDate(e.date))}／${escapeHtml(e.payMode)}方式／案件${e.cases.length}件</div>`,
      showCancelButton: true, confirmButtonText: '登録する', cancelButtonText: 'やめる', confirmButtonColor: '#2ecc71'
    });
    if (!ok.isConfirmed) return;
  }

  const isDaily = e.payMode === OS_MODE_DAILY;
  const saveBtn = document.getElementById('osSaveBtn');
  e.saving = true;
  saveBtn.disabled = true;
  osSetEditorBusy(true, isBulk ? `${e.workerIds.length}人分を登録中...` : '保存中...');
  try {
    const payload = {
      date: e.date, payStatus: e.payStatus, payDate: e.payStatus === '支払済' ? e.payDate : '',
      note: e.note.trim(), requestId: e.requestId, expectedUpdatedAt: e.updatedAt,
      dailyWage: isDaily ? osToInt(e.dailyWage) : '',     // 案件別方式は、日当を空にして送る
      cases: e.cases.map(c => {
        const hasFee = osCaseHasFee(e, c); // 日当に含む案件は、外注費・請求金額を空にして送る
        return {
          rowId: c.rowId, no: c.no,
          sets: c.sets.map(s => ({
            content: s.content.trim(),
            billing: hasFee && String(s.billing).trim() !== '' ? osToInt(s.billing) : '',
            fee: hasFee ? osToInt(s.fee) : ''
          }))
        };
      })
    };
    if (osIsEdit(e)) { payload.original = e.original; payload.workerId = e.workerId; }
    else if (isBulk) payload.workerIds = e.workerIds;
    else payload.workerId = e.workerIds[0];
    const res = await Api.outsourceDaySave(payload);

    // サーバーの確認：同じ担当者・同じ作業日が既にある（保存はされていない）。既存を開いて、案件を追加する
    if (res.needsConfirm) {
      await Swal.fire({ icon: 'info', title: '同じ担当者・同じ作業日の記録があります',
        text: '既存の記録を開きます。内容を確認して、もう一度保存してください。' });
      await osOpenExistingDay(res.existing.dayKey, true);
      return;
    }

    osCloseEditor();
    osAfterDataChanged();
    if (res.bulk) await osShowBulkResult(res);
    else showToast(res.unchanged ? '変更はありませんでした。' : '外注費を保存しました。');
  } catch (err) {
    osShowError(err, '保存に失敗しました。');
  } finally {
    osSetEditorBusy(false);
    e.saving = false;
    saveBtn.disabled = false;
  }
}

/** 一括登録の結果を表示する（全員登録できたときはトースト、スキップ・エラーがあるときは一覧で知らせる） */
async function osShowBulkResult(res) {
  if (res.skippedCount === 0 && res.errorCount === 0) {
    showToast(`${res.createdCount}人分を登録しました。`);
    return;
  }
  const line = (r, icon) => `<div style="margin:4px 0;">${icon} ${escapeHtml(r.workerName)}${r.reason ? `<small style="color:#64748b;">（${escapeHtml(r.reason)}）</small>` : ''}</div>`;
  const created = res.results.filter(r => r.status === 'created');
  const others = res.results.filter(r => r.status !== 'created');
  await Swal.fire({
    icon: res.errorCount > 0 ? 'warning' : 'info',
    title: `登録 ${res.createdCount}人／スキップ ${res.skippedCount}人${res.errorCount ? `／エラー ${res.errorCount}人` : ''}`,
    html: `<div style="text-align:left; font-size:14px;">
      ${others.map(r => line(r, r.status === 'error' ? '❌' : '⏭️')).join('')}
      ${created.length ? `<div style="margin-top:8px; color:#15803d;">登録しました：${created.map(r => escapeHtml(r.workerName)).join('、')}</div>` : ''}
      ${res.skippedCount ? '<div style="margin-top:8px; color:#64748b;">スキップした人は、同じ作業日の記録を個別に開いて、案件を追加してください。</div>' : ''}
    </div>`,
    confirmButtonText: 'OK'
  });
}

async function osCancelDay() {
  const e = OutsourceState.editor;
  if (!e || !osIsEdit(e)) return;
  const res = await Swal.fire({
    icon: 'warning', title: 'この外注作業を取り消しますか？',
    text: 'データは削除されず「取消」として残ります（履歴にも記録されます）。一覧と集計からは外れます。',
    showCancelButton: true, confirmButtonText: '取り消す', cancelButtonText: 'やめる', confirmButtonColor: '#ef4444'
  });
  if (!res.isConfirmed) return;
  osSetEditorBusy(true, '取り消し中...');
  try {
    await Api.outsourceDayCancel(e.original.workerId, e.original.date, e.updatedAt);
    osCloseEditor();
    osAfterDataChanged();
    showToast('外注作業を取り消しました。');
  } catch (err) {
    osShowError(err, '取り消しに失敗しました。');
  } finally {
    osSetEditorBusy(false);
  }
}

/** 保存・取消のあと：案件カードの表示と、開いている一覧を最新にする */
function osAfterDataChanged() {
  OutsourceState.linkMap = null;
  OutsourceState.linkMapPromise = null;
  OutsourceState.monthCache = {}; // 作業日が増減・移動するため、保存済みの月別一覧は捨てて、取り直す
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
  box.innerHTML = '<span class="os-spinner os-spinner-sm"></span> 外注作業：確認中...';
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
      <button type="button" class="os-case-link" onclick="openOutsourceEditor('${escapeForJsAttr(i.dayKey)}')">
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
