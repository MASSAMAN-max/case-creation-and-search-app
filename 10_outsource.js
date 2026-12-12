// =====================================================================
// 10_outsource.js ― 外注費管理の画面
// ---------------------------------------------------------------------
// 【目的】外注担当者の外注費を「外注担当者 × 作業日」で管理する画面。
//   外注管理から、工事セット（案件・工事内容・請求金額・外注費）を登録できる。
//   記録は外注管理用シートだけで持つ（案件データ・カレンダーには書かない）。
//
// 【入力の単位】
//   新規登録 … 外注担当者（複数可）と、案件ごとのカード。案件カードが、作業日（複数可）・工事セット・日当を持つ。
//             保存すると、担当者 × 案件 × 作業日 の行に展開される（同じ担当者・同じ日の記録があれば、その日に案件を追加する）
//   編集     … 既存の1日分（担当者＋作業日）を開く。作業日は1つ
//   ・日当は、案件カードに1つ（その案件の各作業日に、1日分ずつ適用）。設定できるのは1つの案件だけで、他の案件は0で固定する
//   ・日当を入力すると外注費は入力不可。外注費を入力すると日当は入力不可
//   ・外注費は、その案件の全作業日の合計（複数日のときは最終日に計上する）
//   ・外注費も日当も空の案件は「日当に含む」扱い（同じ日に、日当のある案件が必要）
//   ・1つの案件の工事セットは5件まで（6件目を追加しようとすると警告を出す。サーバーも6件以上は保存しない）
//   ・同じ日に同じ案件を、複数のカードに分けることはできない（1案件＝1カード）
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
//   外注担当者を複数選べる（新規案件登録の工事担当者と同じトグル式のリスト）。選んだ全員に、同じ内容で登録する。
//   登録は「担当者 × 作業日」ごとの結果で返り、エラーになった日（同じ案件が既にある日、日当が重複する日など）は、
//   その日だけ登録されない。一度に登録できるのは、担当者 × 案件 × 作業日 で60行まで
//
// 【月の表示方式（暦月／20日締め）】
//   月バーの上の切替ボタンで、「暦月」（1日〜末日）と「20日締め」（前月21日〜当月20日）をワンタッチで切り替える。
//   ・20日締めの月の呼び方：「12月締め」＝12/21〜翌1/20（作業日で判定）。集計（総額・担当者別・支払日別）も、その期間で行う
//   ・集計はGAS側（13_外注費管理.js の outsourceMonthList）。締め日（OS_CLOSING_DAY）は、GAS側の OUTSOURCE_CLOSING_DAY と同じ値にすること
//   ・メモリ保存は、方式ごとに別のキーで持つ（osMonthKey）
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
// 【同じ日の既存記録】
//   同じ外注担当者・同じ作業日の記録が既にあるときは、保存時に、その日へ案件の行を追加する（サーバー側で処理）。
//   既存の日当がある日には、日当を追加できない（その日だけエラーになる）。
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
  month: '',             // 表示中の月（yyyy-MM）。20日締めのときは「締めの月」（12月締め＝12/21〜翌1/20）
  closing: false,        // true：20日締めの期間で表示 ／ false：暦月で表示
  monthData: null,       // 月別一覧のGAS応答（days／summary／byWorker／byPayDate）
  filter: { workerId: '', payStatus: '' }, // 一覧の絞り込み（画面上だけで行う）
  linkMap: null,         // 案件No → 外注作業の一覧（案件カード表示用）
  linkMapPromise: null,  // 読み込み中のPromise（二重に読みに行かないため）
  monthCache: {},        // 読み込み済みの月別一覧（osMonthKey の値 → { data, fetchedAt }）。メモリだけに保存する
  monthFetching: {},     // 読み込み中の月（osMonthKey の値 → Promise）。同じ月を二重に読みに行かないため
  busyCount: 0,          // 通信中の処理の数（0のとき、処理中の表示を消す）
  editor: null           // 入力・編集画面の状態（開いている間だけ）
};

// 報酬方式の値（GAS側の OUTSOURCE_MODE_* と同じ）
const OS_MODE_DAILY = '日当';
const OS_MODE_PER_CASE = '案件別';

// 外注費の締め日（毎月）。GAS側の OUTSOURCE_CLOSING_DAY と同じ値にすること
const OS_CLOSING_DAY = 20;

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

/** メモリ保存・取得中の管理に使うキー（暦月と20日締めは、同じ月の番号でも別のデータ） */
function osMonthKey(month, closing) {
  return (closing ? 'closing:' : 'month:') + month;
}

/** 「今月」にあたる月。暦月は今日の月、20日締めは今日を含む期間の月（12/12 → 11月締め、12/25 → 12月締め） */
function osCurrentMonthFor(closing) {
  const today = osToday();
  if (!closing) return today.slice(0, 7);
  return Number(today.slice(8, 10)) > OS_CLOSING_DAY ? today.slice(0, 7) : osShiftMonth(today.slice(0, 7), -1);
}

/** 月の期間（作業日の範囲）を { start, end }（yyyy-MM-dd）で返す。GAS側の getOutsourcePeriod_ と同じ考え方 */
function osPeriodOf(month, closing) {
  if (!closing) {
    const lastDay = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate(); // 翌月0日＝当月末日
    return { start: `${month}-01`, end: `${month}-${String(lastDay).padStart(2, '0')}` };
  }
  return {
    start: `${osShiftMonth(month, -1)}-${String(OS_CLOSING_DAY + 1).padStart(2, '0')}`,
    end: `${month}-${String(OS_CLOSING_DAY).padStart(2, '0')}`
  };
}

/** 期間を「12/21〜1/20」の形にする */
function osPeriodText(month, closing) {
  const p = osPeriodOf(month, closing);
  const md = d => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  return `${md(p.start)}〜${md(p.end)}`;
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

        <!-- 表示方式の切替（暦月／20日締め） -->
        <div class="os-mode-bar" role="group" aria-label="表示方式">
          <button type="button" id="osModeMonth" class="os-mode-btn" data-os-action="mode-month">暦月</button>
          <button type="button" id="osModeClosing" class="os-mode-btn" data-os-action="mode-closing">${OS_CLOSING_DAY}日締め</button>
        </div>
        <div class="os-month-bar">
          <button type="button" class="os-icon-btn" data-os-action="prev-month" aria-label="前の月"><span class="material-symbols-outlined">chevron_left</span></button>
          <input type="month" id="osMonthInput">
          <button type="button" class="os-icon-btn" data-os-action="next-month" aria-label="次の月"><span class="material-symbols-outlined">chevron_right</span></button>
          <button type="button" class="btn os-today-btn" data-os-action="this-month">今月</button>
        </div>
        <div id="osPeriodText" class="os-period-text"></div>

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
        <!-- 下部は固定（本体だけがスクロールする）。外注費の合計も、ここに置く -->
        <div class="os-editor-foot">
          <div class="os-foot-total">外注費の合計（見込み）<b id="osAmountPreview">¥0</b></div>
          <div class="os-foot-actions">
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
    await osLoadMonth(OutsourceState.month || osCurrentMonthFor(OutsourceState.closing));
  } catch (err) {
    osShowError(err, '外注費管理の読み込みに失敗しました。');
  }
}

function osCloseScreen() {
  document.getElementById('osScreen').style.display = 'none';
  document.body.style.overflow = '';
  osUpdateBodyClass();
}

/** 月別一覧を、サーバーから取得してメモリに保存する（同じ月・同じ方式を取得中なら、その取得を待つ） */
function osFetchMonth(month, closing) {
  const key = osMonthKey(month, closing);
  if (OutsourceState.monthFetching[key]) return OutsourceState.monthFetching[key];
  const promise = Api.outsourceMonthList(month, closing)
    .then(data => {
      OutsourceState.monthCache[key] = { data: data, fetchedAt: Date.now() };
      return data;
    })
    .finally(() => { delete OutsourceState.monthFetching[key]; });
  OutsourceState.monthFetching[key] = promise;
  return promise;
}

/** 表示方式の切替ボタンの見た目と、集計期間の表示を、今の状態に合わせる */
function osUpdateModeBar() {
  const closing = OutsourceState.closing;
  document.getElementById('osModeMonth').classList.toggle('active', !closing);
  document.getElementById('osModeClosing').classList.toggle('active', closing);
  document.getElementById('osPeriodText').textContent =
    closing ? `集計期間：${osPeriodText(OutsourceState.month, true)}（作業日）` : '';
}

/** 表示方式（暦月／20日締め）を切り替える。今の月を見ていたときは、切り替え後も「今月」を表示する */
function osSetClosingMode(closing) {
  if (OutsourceState.closing === closing) return;
  const wasCurrent = OutsourceState.month === osCurrentMonthFor(OutsourceState.closing);
  OutsourceState.closing = closing;
  osLoadMonth(wasCurrent ? osCurrentMonthFor(closing) : OutsourceState.month);
}

/**
 * 指定した月の一覧・集計を表示する
 *   ・メモリに保存済みなら、すぐ表示し、裏で最新を取得して、変わっていれば表示を更新する
 *   ・未保存なら、「読み込み中」を出して取得する
 */
async function osLoadMonth(month) {
  const closing = OutsourceState.closing;
  const key = osMonthKey(month, closing);
  OutsourceState.month = month;
  document.getElementById('osMonthInput').value = month;
  osUpdateModeBar();
  const cached = OutsourceState.monthCache[key];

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
    const fresh = await osFetchMonth(month, closing);
    if (OutsourceState.month !== month || OutsourceState.closing !== closing) return; // 取得中に別の月・別の方式へ移動していたら、表示は更新しない（保存はされている）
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
  osPrefetchMonths(month, closing);
}

/** 前後の月（同じ表示方式）を、先に読み込んでおく（月の切り替えを速くするため。失敗しても何もしない） */
function osPrefetchMonths(month, closing) {
  [osShiftMonth(month, -1), osShiftMonth(month, 1)].forEach(m => {
    const key = osMonthKey(m, closing);
    if (OutsourceState.monthCache[key] || OutsourceState.monthFetching[key]) return;
    osFetchMonth(m, closing).catch(() => {});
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
      <div class="os-total-label">${escapeHtml(OutsourceState.month.replace('-', '年'))}月${OutsourceState.closing ? '締め' : ''}の総外注費</div>
      <div class="os-total-value">${osYen(s.total)}</div>
      <div class="os-total-break">
        <div><span>日当</span><b>${osYen(s.dailyTotal)}</b></div>
        <div><span>外注費（日当以外）</span><b>${osYen(s.perCaseTotal)}</b></div>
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
        <span class="os-badge os-badge-mode">${escapeHtml(d.payMode)}${d.hasSeparateFee ? '＋外注費' : ''}</span>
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
  else if (action === 'this-month') osLoadMonth(osCurrentMonthFor(OutsourceState.closing));
  else if (action === 'mode-month') osSetClosingMode(false);
  else if (action === 'mode-closing') osSetClosingMode(true);
}

// =====================================================================
// ② 入力・編集画面
// =====================================================================
// 【データの形】
//   新規登録 … 「担当者（複数可）」と、案件ごとのカード。案件カードが、作業日（複数可）・工事セット・日当を持つ。
//             保存時に、担当者 × 案件 × 作業日 の行に展開される（展開はGAS側）。
//   編集     … 既存の1日分（担当者＋作業日）を開く。作業日は1つで、案件カードに作業日の欄は出さない。
//
// 【日当と外注費のルール】
//   ・日当は案件カードに1つ（その案件の各作業日に、1日分ずつ適用）。設定できるのは1つの案件だけで、他の案件の日当は0で固定する
//   ・日当を入力すると、その案件の外注費は入力できない。外注費を入力すると、その案件の日当は入力できない
//   ・外注費は、その案件の全作業日の「合計」（複数日のときは最終日に計上する）
//   ・外注費も日当も空の案件は「日当に含む」扱い（同じ日に、日当のある案件が必要。GAS側で確認する）
//   ・請求金額は常に入力できる。外注費の自動入力（請求金額 × 外注費支払率）は、日当が入力されている案件では行わない
//   ・工事セットは、1つの案件に5件まで

// 担当者リスト（トグル式ドロップダウン）のUID。04_form_parts.js の複数選択UIの要素IDに使う
const OS_WORKER_LIST_UID = 'osWorkers';
// 担当者が未選択のときの表示（支払状況と横並びにするため短くしている。複数選べることをここで伝える）
const OS_WORKER_PLACEHOLDER = '選択（複数可）';
// 新規登録で一度に作れる行数の上限（担当者数 × 案件数 × 作業日数）。GAS側の OUTSOURCE_MAX_BULK_ROWS と同じ値にすること
const OS_MAX_BULK_ROWS = 60;
// 案件の施工予定日を作業日の初期値にするときの日数の上限（これを超える長い施工期間は、開始日だけを入れる）
const OS_PREFILL_MAX_DAYS = 14;
// 案件カードの色の種類数（style.css の .os-case-color-N と揃える）
const OS_CASE_COLOR_COUNT = 6;

/** 既存の1日分の編集か（開いた時点の「担当者＋作業日」を持っていれば、編集） */
function osIsEdit(e) {
  return !!e.original;
}

/** 1日分のキー（"作業日|担当者ID"）を、作業日と担当者IDに分ける */
function osSplitDayKey(dayKey) {
  const i = String(dayKey).indexOf('|');
  return { date: String(dayKey).slice(0, i), workerId: String(dayKey).slice(i + 1) };
}

/** 案件カード（と候補一覧の追加済みの行）の色クラス。追加した順に、色を循環させる */
function osCaseColorClass(index) {
  return `os-case-color-${(index % OS_CASE_COLOR_COUNT) + 1}`;
}

/** この案件に、日当が入力されているか（0・空欄は「なし」） */
function osHasWage(c) {
  return (osToInt(c.dailyWage) || 0) > 0;
}

/** "yyyy-MM-dd" の開始〜終了（両端を含む）を配列にする。UTCで数えるため、端末のタイムゾーンに左右されない */
function osListDates(start, end) {
  const toUtc = s => { const m = s.split('-').map(Number); return Date.UTC(m[0], m[1] - 1, m[2]); };
  const result = [];
  for (let t = toUtc(start); t <= toUtc(end); t += 86400000) {
    result.push(new Date(t).toISOString().slice(0, 10));
    if (result.length > 366) break; // 異常な期間でも止まるための安全装置
  }
  return result;
}

/** 入力・編集画面の、新規登録の初期状態を作る */
function osNewEditorState() {
  return {
    original: null,            // 編集のとき：開いた時点の { workerId, date }（担当者や作業日を変えても、元の行を特定するため）
    updatedAt: '', requestId: osNewRequestId(),
    date: osToday(),           // 編集のときだけ使う（新規登録の作業日は、案件カードごとに持つ）
    workerId: '',              // 編集のときの担当者
    workerIds: [],             // 新規登録で選んだ担当者（2人以上なら、同じ内容で一括登録する）
    payStatus: '未払い', payDate: '', note: '',
    cases: [],                 // 案件ごとのカード：[{ rowId, no, caseName, dates, dailyWage, sets: [{ content, billing, fee }], orig }]
    hiddenInvalidCount: 0, allCasesInvalid: false, dailyConflict: false,
    picker: { keyword: '' },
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
      editor.cases.push(osNewCaseFor(options.presetCaseNo));
    }

    OutsourceState.editor = editor;
    osRenderEditor();
    document.getElementById('osEditor').style.display = 'flex';
    osUpdateBodyClass();
    document.getElementById('osCancelDayBtn').style.display = osIsEdit(editor) ? '' : 'none';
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
  return {
    rowId: c.rowId, no: String(c.no), caseName: c.caseName, dates: [],
    dailyWage: (c.dailyWage === null || c.dailyWage === undefined) ? '' : String(c.dailyWage),
    sets: sets, orig: sets.map(s => ({ billing: s.billing, fee: s.fee }))
  };
}

/** GASから届いた1日分を、編集画面の状態に反映する */
function osApplyDayToEditor(editor, day) {
  editor.original = { workerId: day.workerId, date: day.date };
  editor.updatedAt = day.updatedAt;
  editor.date = day.date;
  editor.workerId = day.workerId;
  editor.workerIds = [day.workerId];
  editor.payStatus = day.payStatus;
  editor.payDate = day.payDate;
  editor.note = day.note;
  editor.hiddenInvalidCount = day.hiddenInvalidCount || 0;
  editor.allCasesInvalid = !!day.allCasesInvalid;
  editor.dailyConflict = !!day.dailyConflict;
  // 「案件無効」の支払済は、無効な案件も表示されるが、保存内容には含めない（無効案件の行はサーバーが残す）
  editor.cases = day.cases.filter(c => c.valid).map(osCaseFromView);

  // 日当は、1つの案件にだけ置く。複数の行に入っていた場合（日当の重複）は、最初の1つだけを残す。
  // 日当が、表示されない行（削除された案件）に入っていた場合は、最初の案件に置く（サーバーも同じ整理をする）
  const owner = editor.cases.findIndex(osHasWage);
  editor.cases.forEach((c, i) => { if (i !== owner) c.dailyWage = ''; });
  if (owner === -1 && day.dailyWage && editor.cases.length > 0) editor.cases[0].dailyWage = String(day.dailyWage);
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

/**
 * 作業日の初期値の提案：案件の最初の施工枠の期間（開始〜終了）の各日。
 * 期間が長すぎる（OS_PREFILL_MAX_DAYS日を超える）ときは、開始日だけにする。施工日が無ければ空（編集できる）
 */
function osSuggestDates(record) {
  const slot = osGetUsedSlots(record).find(s => /^\d{4}-\d{2}-\d{2}$/.test(String(s.start)));
  if (!slot) return [];
  const end = /^\d{4}-\d{2}-\d{2}$/.test(String(slot.end)) && slot.end >= slot.start ? slot.end : slot.start;
  const dates = osListDates(slot.start, end);
  return dates.length <= OS_PREFILL_MAX_DAYS ? dates : [slot.start];
}

/** 案件のカード（新規）を1つつくる。工事セットは1件から始める */
function osNewCaseFor(no) {
  const record = osFindRecord(no);
  const dates = record ? osSuggestDates(record) : [];
  return {
    rowId: '', no: String(no), caseName: record ? record.案件名 : '', dates: dates, dailyWage: '', orig: null,
    sets: [{ content: record ? osSuggestContent(record, dates[0] || '') : '', billing: '', fee: '' }]
  };
}

function osCloseEditor() {
  document.getElementById('osEditor').style.display = 'none';
  OutsourceState.editor = null;
  osUpdateBodyClass();
}

/** 入力フォーム全体を描き直す（入力途中の値は editor に反映済みのものを使う） */
function osRenderEditor() {
  const e = OutsourceState.editor;
  const edit = osIsEdit(e);
  const workerOptions = OutsourceState.workers.map(w =>
    `<option value="${escapeAttr(w.id)}" ${w.id === e.workerId ? 'selected' : ''}>${escapeHtml(w.name)}</option>`).join('');
  // 既存データの担当者が、その後に外注権限でなくなっていても、選択肢に残す
  const workerKnown = !e.workerId || OutsourceState.workers.some(w => w.id === e.workerId);
  const extraWorkerOption = workerKnown ? '' :
    `<option value="${escapeAttr(e.workerId)}" selected>${escapeHtml(e.workerId)}（現在は外注権限なし）</option>`;

  document.getElementById('osEditorBody').innerHTML = `
    <div class="os-form-grid">
      ${edit ? `
      <div class="form-group os-wide">
        <label>作業日 <span class="os-req">必須</span></label>
        <input type="date" id="osFDate" value="${escapeAttr(e.date)}" onclick="this.showPicker?.()">
      </div>` : ''}
      ${osRenderWorkerField(e, workerOptions, extraWorkerOption)}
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

    <div class="os-section-title"><span class="material-symbols-outlined">assignment</span> 作業した案件（<span id="osCaseCount">0</span>件）</div>
    <!-- 入力ルール（長い説明文は、ボタンを押したときだけ表示する） -->
    <details class="os-rules">
      <summary class="os-rules-btn"><span class="material-symbols-outlined">help</span> 入力ルール</summary>
      <div class="os-rules-body">
        <div class="os-note">日当は、案件の作業日1日ごとに適用されます。設定できるのは1つの案件だけで、他の案件の日当は0で固定されます。日当を入力すると外注費は入力できず、外注費を入力すると日当は入力できません。</div>
        <div class="os-note">外注費は、その案件の全作業日の合計です（複数日のときは、最終日に計上します）。外注費も日当も空の案件は「日当に含む」扱いになり、同じ日に日当のある案件が必要です。工事セットは、1つの案件に${OutsourceState.maxSets}件まで追加できます。</div>
        ${OutsourceState.payRate !== null ? `<div class="os-note">請求金額を入力すると、外注費に「請求金額 × ${OutsourceState.payRate}（端数切り捨て）」が自動入力されます（変更できます）。日当が入力されている案件では、自動入力しません。</div>` : ''}
      </div>
    </details>
    ${e.hiddenInvalidCount > 0 ? `<div class="os-note">※ 削除された案件の行が ${e.hiddenInvalidCount} 件あります（表示されません。保存しても残ります）。</div>` : ''}
    ${e.allCasesInvalid ? '<div class="os-note os-note-warn">※ 案件がすべて削除されています。内容の確認のみ行えます。</div>' : ''}
    ${e.dailyConflict ? '<div class="os-note os-note-warn">※ 日当が複数の行に入っています（集計では1回だけ数えます）。保存すると、最初の行だけに整理されます。</div>' : ''}
    <div id="osCaseList"></div>

    <div class="os-picker">
      <div class="os-picker-title">案件を追加</div>
      <input type="text" id="osPKeyword" value="${escapeAttr(e.picker.keyword)}" placeholder="キーワード（No、案件名、施主名、住所、発注元）">
      <div id="osPickerResult"></div>
    </div>`;

  osBindEditorInputs();
  osRenderCaseList();
  osRenderPicker();
  if (!edit) osInitWorkerList();
  osUpdateEditorTitle();
}

/**
 * 担当者の入力欄のHTML
 *   新規登録 … 新規案件登録の「工事担当者」と同じ形式のトグル式ドロップダウン（複数選択可。2人以上なら、同じ内容で一括登録する）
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
  // 中身（トグルの一覧）は、描画後に osInitWorkerList() が作る
  return `
      <div class="form-group">
        <label>外注担当者 <span class="os-req">必須</span></label>
        ${buildFilterMultiSelectHtml(OS_WORKER_LIST_UID, OS_WORKER_PLACEHOLDER)}
      </div>`;
}

/**
 * 外注担当者のトグル一覧を作る。
 * 04_form_parts.js の initWorkerMultiSelect は「名前」を値にするが、外注担当者はIDで識別するため、
 * 同じHTML構造（同じCSS）で「値＝ID、表示＝名前」の一覧をここで作る。
 */
function osInitWorkerList() {
  const e = OutsourceState.editor;
  const listDiv = document.getElementById(`workerCheckboxList_${OS_WORKER_LIST_UID}`);
  if (!e || !listDiv) return;

  listDiv.innerHTML = OutsourceState.workers.map(w => `
    <label class="worker-toggle-row">
      <span class="toggle-switch">
        <input type="checkbox" value="${escapeAttr(w.id)}" ${e.workerIds.indexOf(w.id) !== -1 ? 'checked' : ''} onchange="osOnWorkerToggle()">
        <span class="toggle-slider"></span>
      </span>
      <span class="worker-toggle-label">${escapeHtml(w.name)}</span>
    </label>`).join('') || '<div style="padding:10px; color:#94a3b8; font-size:13px;">外注担当者がいません</div>';

  osSyncWorkerSummary();
}

/** チェックされている担当者のIDの一覧 */
function osGetCheckedWorkerIds() {
  const listDiv = document.getElementById(`workerCheckboxList_${OS_WORKER_LIST_UID}`);
  return listDiv ? Array.from(listDiv.querySelectorAll('input[type="checkbox"]:checked')).map(c => c.value) : [];
}

/** ボタンの表示（選択中の名前）とhiddenの値を、チェック状態に合わせる */
function osSyncWorkerSummary() {
  const summary = document.getElementById(`workerSummary_${OS_WORKER_LIST_UID}`);
  const hidden = document.getElementById(`workerHiddenInput_${OS_WORKER_LIST_UID}`);
  if (!summary || !hidden) return;
  const ids = osGetCheckedWorkerIds();
  const names = ids.map(id => (OutsourceState.workers.find(w => w.id === id) || { name: id }).name);
  hidden.value = ids.join(',');
  summary.textContent = names.length ? names.join('、') : OS_WORKER_PLACEHOLDER;
  summary.style.color = names.length ? '#1e293b' : '#94a3b8';
}

/** トグルを操作したとき（トグルのインラインのonchangeから呼ばれる） */
function osOnWorkerToggle() {
  osSyncWorkerSummary();
  osOnWorkersChanged(osGetCheckedWorkerIds());
}

/** 新規登録で、担当者の選択が変わったとき */
function osOnWorkersChanged(ids) {
  const e = OutsourceState.editor;
  if (!e || osIsEdit(e)) return;
  e.workerIds = ids;
  osUpdateEditorTitle();
  osUpdateAmountPreview();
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

/** 入力欄の変更を editor に反映するための設定（描き直しのたびに行う） */
function osBindEditorInputs() {
  const e = OutsourceState.editor;
  const on = (id, event, fn) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(event, fn); // 編集のときだけある欄は、無ければ何もしない
  };

  on('osFDate', 'change', (ev) => { e.date = ev.target.value; });
  on('osFWorker', 'change', (ev) => {
    e.workerId = ev.target.value;
    e.workerIds = ev.target.value ? [ev.target.value] : [];
  });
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
  on('osPKeyword', 'input', (ev) => { e.picker.keyword = ev.target.value; osRenderPicker(); });

  // 案件カードの入力欄（描き直しが多いので、入力イベントは親でまとめて受ける）
  const caseList = document.getElementById('osCaseList');
  const onCaseInput = (ev) => {
    // 日当
    const wageInput = ev.target.closest('[data-case-wage]');
    if (wageInput) {
      formatMoneyInput(wageInput); // カンマ区切りで表示する（07_record_form.js）
      e.cases[Number(wageInput.dataset.caseIndex)].dailyWage = parseMoney(wageInput.value);
      osRefreshLocks();
      osUpdateAmountPreview();
      return;
    }

    // 工事セット（工事内容・請求金額・外注費）
    const input = ev.target.closest('[data-set-field]');
    if (!input) return;
    const caseState = e.cases[Number(input.dataset.caseIndex)];
    const set = caseState.sets[Number(input.dataset.setIndex)];
    const field = input.dataset.setField;
    if (field === 'billing' || field === 'fee') {
      // 金額はカンマ区切りで表示し、状態には数字だけの文字列を持つ（案件管理の入力と同じ）
      formatMoneyInput(input);
      set[field] = parseMoney(input.value);
      // 請求金額を入力（変更）するたびに、外注費を「請求金額 × 外注費支払率」で自動入力（上書き）する。外注費は、その後に自由に変更できる。
      // 日当が入力されている案件では、外注費は入力できないため、自動入力しない
      if (field === 'billing' && OutsourceState.payRate !== null && !osHasWage(caseState)) {
        set.fee = osCalcStandardFee(set.billing);
        const feeInput = caseList.querySelector(`[data-set-field="fee"][data-case-index="${input.dataset.caseIndex}"][data-set-index="${input.dataset.setIndex}"]`);
        if (feeInput) feeInput.value = formatMoney(set.fee);
      }
      osRefreshLocks();
    } else {
      set[field] = input.value;
    }
    osUpdateAmountPreview();
  };
  caseList.addEventListener('input', onCaseInput);
  caseList.addEventListener('change', (ev) => {
    if (ev.target.tagName === 'SELECT') onCaseInput(ev); // プルダウンは、環境により change だけが来ることがある
  });
}

/**
 * 日当・外注費の入力不可の状態を、現在の入力内容に合わせる（入力のたびに呼ぶ。入力中の欄を描き直さない）
 *   ・日当：他の案件に日当がある、またはこの案件に外注費が入っているとき、入力不可（0で固定）
 *   ・外注費：この案件に日当が入っているとき、入力不可
 */
function osRefreshLocks() {
  const e = OutsourceState.editor;
  const box = document.getElementById('osCaseList');
  if (!e || !box) return;

  const owner = e.cases.findIndex(osHasWage); // 日当が入っている案件（無ければ -1）
  e.cases.forEach((c, ci) => {
    const hasWage = osHasWage(c);
    const anyFee = c.sets.some(s => s.fee !== '');

    // 日当の欄。固定するときは0を表示する（状態の値は空のまま。0円の日当として保存しない）
    const wageInput = box.querySelector(`[data-case-wage][data-case-index="${ci}"]`);
    if (wageInput) {
      const wageLocked = !hasWage && ((owner !== -1 && owner !== ci) || anyFee);
      const wasDisabled = wageInput.disabled;
      wageInput.disabled = wageLocked;
      if (wageLocked) wageInput.value = '0';
      else if (wasDisabled) wageInput.value = formatMoney(c.dailyWage); // 固定が解けたとき、入力値に戻す
    }

    // 外注費の欄（請求金額は、日当があっても入力できる）
    box.querySelectorAll(`[data-set-field="fee"][data-case-index="${ci}"]`).forEach(feeInput => {
      feeInput.disabled = hasWage;
    });
  });
}

/** 「外注費の合計（見込み）」の表示を更新する（日当 × 作業日数 ＋ 外注費の合計。新規登録は、選んだ担当者の人数分） */
function osUpdateAmountPreview() {
  const e = OutsourceState.editor;
  const el = document.getElementById('osAmountPreview');
  if (!e || !el) return;
  const workerCount = osIsEdit(e) ? 1 : Math.max(1, e.workerIds.length);
  let total = 0;
  e.cases.forEach(c => {
    const days = osIsEdit(e) ? 1 : c.dates.length;
    total += (osToInt(c.dailyWage) || 0) * days + c.sets.reduce((sum, s) => sum + (osToInt(s.fee) || 0), 0);
  });
  el.textContent = osYen(total * workerCount) + (workerCount >= 2 ? `（${workerCount}人分）` : '');
}

/**
 * 案件カードの一覧を表示する
 *   ・各カードに、作業日（新規登録のみ。複数可）・工事セット（最大5件。請求金額・外注費）・日当を、最初から表示する
 *   ・工事内容は、案件管理と同じマスタのプルダウン
 *   ・カードは追加した順に色分けする（候補一覧の追加済みの行も、同じ色になる）
 */
function osRenderCaseList() {
  const e = OutsourceState.editor;
  const box = document.getElementById('osCaseList');
  const edit = osIsEdit(e);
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
    const sub = rec ? [formatDisplayText(rec.発注元), rec.現場住所].filter(Boolean).join(' / ') : ''; // 発注元は法人格を省いて表示（02_utils.js）
    const moneyAttrs = `type="text" inputmode="numeric" autocomplete="off" data-case-index="${ci}" style="width:100%; text-align:right;"`;

    // 作業日（新規登録のみ。編集は、1日分を開いているため出さない）
    const chips = c.dates.map(d => `
        <span class="os-date-chip">${escapeHtml(osShortDate(d))}
          <button type="button" data-os-action="remove-date" data-case-index="${ci}" data-date="${escapeAttr(d)}" aria-label="この作業日を外す">×</button>
        </span>`).join('') || '<span class="os-empty-small">作業日が未設定です</span>';
    const datesHtml = edit ? '' : `
      <div class="os-case-dates">
        <div class="os-field-label"><span>作業日（${c.dates.length}日）</span><span class="os-req">必須</span></div>
        <div class="os-date-chips">${chips}</div>
        <div class="os-date-add">
          <input type="date" data-case-date-input data-case-index="${ci}" onclick="this.showPicker && this.showPicker();">
          <button type="button" class="os-mini-btn" data-os-action="add-date" data-case-index="${ci}">＋ 追加</button>
        </div>
      </div>`;

    const setLines = c.sets.map((s, si) => `
        <div class="os-set-line">
          <div class="os-set-fields">
            <label class="os-set-field">
              <span class="os-field-label">工事内容${c.sets.length > 1 ? `（${si + 1}）` : ''}</span>
              <select data-case-index="${ci}" data-set-index="${si}" data-set-field="content" style="width:100%;">${buildOptionsHtml(contentList, { currentVal: s.content })}</select>
            </label>
            <label class="os-set-field">
              <span class="os-field-label">請求金額（円）</span>
              <input ${moneyAttrs} data-set-index="${si}" data-set-field="billing" value="${escapeAttr(formatMoney(s.billing))}" placeholder="例：120,000">
            </label>
            <label class="os-set-field">
              <span class="os-field-label">外注費（円）</span>
              <input ${moneyAttrs} data-set-index="${si}" data-set-field="fee" value="${escapeAttr(formatMoney(s.fee))}" placeholder="例：84,000">
            </label>
          </div>
          ${c.sets.length > 1 ? `<button type="button" class="os-icon-btn os-set-remove" data-os-action="remove-set" data-case-index="${ci}" data-set-index="${si}" aria-label="この工事セットを外す"><span class="material-symbols-outlined">close</span></button>` : ''}
        </div>`).join('');

    return `
    <div class="os-set-card ${osCaseColorClass(ci)}">
      <div class="os-set-head">
        <div class="os-link-main">
          <span class="os-case-badge">案件 ${ci + 1}</span>
          <div class="os-link-title">${title}</div>
          ${sub ? `<div class="os-link-sub">${escapeHtml(sub)}</div>` : ''}
        </div>
        <button type="button" class="os-icon-btn" data-os-action="remove-case" data-case-index="${ci}" aria-label="この案件を外す"><span class="material-symbols-outlined">close</span></button>
      </div>
      ${datesHtml}
      ${setLines}
      <button type="button" class="os-mini-btn os-add-set" data-os-action="add-set" data-case-index="${ci}">＋ 工事セットを追加（${c.sets.length}/${max}）</button>
      <div class="os-set-fields os-wage-row">
        <label class="os-set-field">
          <span class="os-field-label">日当（円${edit ? '' : '／1日あたり'}）</span>
          <input ${moneyAttrs} data-case-wage value="${escapeAttr(formatMoney(c.dailyWage))}" placeholder="例：30,000">
        </label>
      </div>
    </div>`;
  }).join('');

  osRefreshLocks();
  osUpdateAmountPreview();
}

/** 作業日を1日、案件に追加する（入力欄の日付を、案件カードの作業日に加える） */
function osAddCaseDate(ci) {
  const e = OutsourceState.editor;
  const box = document.getElementById('osCaseList');
  const c = e && e.cases[ci];
  if (!c) return;
  const input = box.querySelector(`input[data-case-date-input][data-case-index="${ci}"]`);
  const value = input ? input.value : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    showToast('追加する日付を選んでから「追加」を押してください。', true);
    return;
  }
  if (c.dates.indexOf(value) !== -1) {
    showToast('その日はすでに追加されています。', true);
    return;
  }
  c.dates.push(value);
  c.dates.sort();
  osRenderCaseList();
}

// ---------------------------------------------------------------------
// 案件の候補（読み込み済みの案件データから、キーワードで画面上で絞り込む）
// ---------------------------------------------------------------------

/** キーワードに合う案件の候補を作る（案件Noの新しい順） */
function osBuildCandidates() {
  const e = OutsourceState.editor;
  const keyword = normalizeText(e.picker.keyword || ''); // 02_utils.js の正規化（全角半角・大文字小文字をそろえる）
  if (keyword === '') return { hasCondition: false, list: [] };

  const list = [];
  (allRecordsCache || []).forEach(rec => {
    const hay = normalizeText([rec.No, rec.案件名, rec.施主名, rec.現場住所, rec.発注元].join(' '));
    if (hay.indexOf(keyword) !== -1) list.push(rec);
  });
  list.sort((a, b) => Number(b.No) - Number(a.No));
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
    box.innerHTML = '<div class="os-empty-small">キーワードを入力すると案件が表示されます。</div>';
    return;
  }
  if (result.list.length === 0) {
    box.innerHTML = '<div class="os-empty-small">該当する案件がありません。キーワードを変えて探してください。</div>';
    return;
  }

  const shown = result.list.slice(0, OUTSOURCE_MAX_CANDIDATES);
  box.innerHTML = shown.map(rec => {
    // 同じ案件は1つのカードにまとめる。追加済みの案件は、案件カードと同じ色を付けて見分けられるようにする
    const addedIndex = e.cases.findIndex(x => x.no === String(rec.No));
    const added = addedIndex !== -1;
    return `
    <div class="os-cand ${added ? `os-cand-added ${osCaseColorClass(addedIndex)}` : ''}">
      <div class="os-cand-head">
        <div class="os-cand-main">
          <div class="os-cand-title">No.${escapeHtml(rec.No)} ${escapeHtml(rec.案件名)}<small>${escapeHtml(formatDisplayText(rec.発注元))}</small></div>
        </div>
        <button type="button" class="os-add-btn" ${added ? 'disabled' : ''} data-os-action="add-case" data-no="${escapeAttr(rec.No)}">${added ? '追加済' : '追加'}</button>
      </div>
    </div>`;
  }).join('') + (result.list.length > shown.length
    ? `<div class="os-empty-small">ほかにも ${result.list.length - shown.length} 件あります。キーワードで絞り込んでください。</div>` : '');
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
  else if (action === 'add-case' && e) {
    if (e.cases.some(c => c.no === String(btn.dataset.no))) return; // 同じ案件は1つのカードにまとめる
    e.cases.push(osNewCaseFor(btn.dataset.no));
    osRenderCaseList();
    osRenderPicker();
  }
  else if (action === 'remove-case' && e) {
    e.cases.splice(Number(btn.dataset.caseIndex), 1);
    osRenderCaseList();
    osRenderPicker();
  }
  else if (action === 'add-date' && e) osAddCaseDate(Number(btn.dataset.caseIndex));
  else if (action === 'remove-date' && e) {
    const c = e.cases[Number(btn.dataset.caseIndex)];
    c.dates = c.dates.filter(d => d !== btn.dataset.date);
    osRenderCaseList();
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
 *   ・外注費を入力している案件のみ（日当の案件・外注費が空の案件は対象外）。支払率が未設定なら、確認しない
 *   ・編集では、開いた後に金額を変更した工事セットだけが対象（変更していないものは、確認しない）
 *   戻り値：保存してよければ true、入力に戻るなら false
 */
async function osConfirmFeeMismatch(e) {
  if (OutsourceState.payRate === null) return true;

  const mismatches = [];
  e.cases.filter(c => !osHasWage(c) && c.sets.some(s => s.fee !== '')).forEach(c => {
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

/** 入力内容の確認（サーバーでも確認するが、先に分かりやすく知らせる） */
function osValidateEditor(e) {
  const edit = osIsEdit(e);
  if (edit) {
    if (!e.date) return '作業日を入力してください。';
    if (!e.workerId) return '外注担当者を選択してください。';
  } else if (e.workerIds.length === 0) {
    return '外注担当者を選択してください。';
  }
  if (e.payStatus === '支払済' && !e.payDate) return '支払済の場合は、支払日を入力してください。';
  if (e.cases.length === 0) return '作業した案件を1件以上追加してください。';

  let rows = 0; // 新規登録で作られる行数（案件ごとの作業日数の合計 × 担当者数）
  for (const c of e.cases) {
    if (!edit) {
      if (c.dates.length === 0) return `案件No ${c.no}：作業日を1日以上追加してください。`;
      rows += c.dates.length;
    }
    if (c.sets.length === 0 || c.sets.length > OutsourceState.maxSets) return `工事セットは1〜${OutsourceState.maxSets}件にしてください（案件No ${c.no}）。`;
    for (const s of c.sets) {
      if (String(s.billing).trim() !== '' && osToInt(s.billing) === null) return `請求金額は0以上の整数で入力してください（案件No ${c.no}）。`;
    }
    const feeCount = c.sets.filter(s => s.fee !== '').length;
    if (feeCount !== 0 && feeCount !== c.sets.length) return `案件No ${c.no}：工事セットは、全てに外注費を入力するか、全て空にしてください。`;
  }
  if (!edit && rows * e.workerIds.length > OS_MAX_BULK_ROWS) {
    return `一度に登録できるのは${OS_MAX_BULK_ROWS}行までです（担当者 × 案件 × 作業日。現在${rows * e.workerIds.length}行）。担当者・案件・作業日を減らして、分けて登録してください。`;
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

  const edit = osIsEdit(e);

  // 複数の担当者・複数の作業日への登録は、取り消しにくいので、保存の前に確認する
  if (!edit && (e.workerIds.length >= 2 || e.cases.some(c => c.dates.length >= 2))) {
    const names = e.workerIds.map(id => (OutsourceState.workers.find(w => w.id === id) || { name: id }).name);
    const rows = e.cases.reduce((sum, c) => sum + c.dates.length, 0) * e.workerIds.length;
    const ok = await Swal.fire({
      icon: 'question', title: `${rows}行を登録します`,
      html: `<div style="text-align:left; font-size:14px;">担当者：${names.map(escapeHtml).join('、')}</div>
             <div style="text-align:left; font-size:14px; margin-top:8px;">${e.cases.map(c =>
               `No.${escapeHtml(c.no)}：${c.dates.length}日（${c.dates.map(d => escapeHtml(osShortDate(d))).join('、')}）`).join('<br>')}</div>
             <div style="margin-top:10px; font-size:13px; color:#64748b;">同じ担当者・同じ日の記録がすでにある場合は、その日に案件を追加します。</div>`,
      showCancelButton: true, confirmButtonText: '登録する', cancelButtonText: 'やめる', confirmButtonColor: '#2ecc71'
    });
    if (!ok.isConfirmed) return;
  }

  const saveBtn = document.getElementById('osSaveBtn');
  e.saving = true;
  saveBtn.disabled = true;
  osSetEditorBusy(true, edit ? '保存中...' : '登録中...');
  try {
    const payload = {
      payStatus: e.payStatus, payDate: e.payStatus === '支払済' ? e.payDate : '',
      note: e.note.trim(), requestId: e.requestId, expectedUpdatedAt: e.updatedAt,
      cases: e.cases.map(c => ({
        rowId: c.rowId, no: c.no,
        dates: edit ? [] : c.dates,
        dailyWage: osHasWage(c) ? osToInt(c.dailyWage) : '',
        sets: c.sets.map(s => ({
          content: s.content.trim(),
          billing: String(s.billing).trim() !== '' ? osToInt(s.billing) : '',
          fee: String(s.fee).trim() !== '' ? osToInt(s.fee) : ''
        }))
      }))
    };
    if (edit) { payload.original = e.original; payload.workerId = e.workerId; payload.date = e.date; }
    else payload.workerIds = e.workerIds;
    const res = await Api.outsourceDaySave(payload);

    osCloseEditor();
    osAfterDataChanged();
    if (res.bulk) await osShowSaveResult(res);
    else showToast(res.unchanged ? '変更はありませんでした。' : '外注費を保存しました。');
  } catch (err) {
    osShowError(err, '保存に失敗しました。');
  } finally {
    osSetEditorBusy(false);
    e.saving = false;
    saveBtn.disabled = false;
  }
}

/** 新規登録の結果を表示する（すべて成功したときはトースト、エラーがあるときは一覧で知らせる） */
async function osShowSaveResult(res) {
  const okCount = res.createdCount + res.mergedCount;
  const summary = `登録 ${res.createdCount}件／既存の日に追加 ${res.mergedCount}件`;
  if (res.errorCount === 0) {
    showToast(`${okCount}件（担当者 × 作業日）を登録しました。` + (res.mergedCount > 0 ? `（${summary}）` : ''));
    return;
  }
  const errors = res.results.filter(r => r.status === 'error');
  await Swal.fire({
    icon: 'warning',
    title: `${summary}／エラー ${res.errorCount}件`,
    html: `<div style="text-align:left; font-size:14px;">
      ${errors.map(r => `<div style="margin:6px 0;">❌ ${escapeHtml(osShortDate(r.date))} ${escapeHtml(r.workerName)}<br><small style="color:#64748b;">${escapeHtml(r.reason || '')}</small></div>`).join('')}
      <div style="margin-top:10px; color:#64748b;">エラーになった日は登録されていません。内容を直して、その日だけ登録し直してください。</div>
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
