// =====================================================================
// 07_record_form.js ― 案件の新規登録・編集フォーム
// ---------------------------------------------------------------------
// 新規登録モーダル、案件の保存（新規・更新の2段階処理）、工事予定・担当割当セットの入力フォーム
// （新規・編集共通。請求金額・外注費の入力と、外注費の自動入力・確認を含む）、外部データの貼り付け連携。
// 読み込み順：index.html の <script> タグの順（01 → 07）。通常の<script>のため、
// 各ファイルで宣言した変数・関数は、他のファイルからそのまま参照できる。
// =====================================================================

window.updateInputWeekday = function(inputEl, spanId) {
  const span = document.getElementById(spanId);
  if (span) span.textContent = getWeekday(inputEl.value);
};

// 施工予定日「開始」が変更されたときの処理（新規登録・編集フォーム共通）
// ・開始日の曜日表示を更新
// ・終了日が未入力（空欄）の場合のみ、終了日に開始日と同じ日付を自動セットする
//   （終了日に既に値が入っている場合は、ユーザーが意図して設定した値を上書きしない）
window.handleWorkStartDateChange = function(startEl, endElId, startSpanId, endSpanId) {
  updateInputWeekday(startEl, startSpanId);
  const endEl = document.getElementById(endElId);
  if (endEl && !endEl.value && startEl.value) {
    endEl.value = startEl.value;
    updateInputWeekday(endEl, endSpanId);
  }
};

// =================================================================
// 金額入力（請求金額・外注費）の共通処理
// -----------------------------------------------------------------
// 【方針】
//  ・画面の入力欄は、カンマ区切り（例：120,000）で表示する。整数のみ（小数・マイナスは入力できない）。
//  ・サーバーへ送る値は、カンマを除いた数字だけの文字列（例："120000"）。空欄は ""。
//  ・外注費は、請求金額を入力（変更）するたびに「請求金額 × 外注費支払率（端数切り捨て）」で自動入力（上書き）する。
//    自動入力された外注費は、ユーザーが自由に変更できる。請求金額を空にすると、外注費も空に戻る。
//  ・外注費支払率は、GASが返す appConfig.outsourceRate（案件管理リストタブの「外注費支払率」）。
//    未設定（null）の場合は、自動入力も確認ダイアログも行わない。
// =================================================================

// 金額の最大桁数（GAS側の AMOUNT_MAX_DIGITS（03_案件データ_登録更新.js）と同じ値にすること）
const MONEY_MAX_DIGITS = 12;

// 入力された文字列から、数字だけを取り出して返す（全角数字は半角にする。数字が無ければ ""）。
// 先頭の0は取り除く（"007" → "7"。"0" だけは残す）
function parseMoney(text) {
  const half = String(text === null || text === undefined ? "" : text)
    .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const digits = half.replace(/[^0-9]/g, "").replace(/^0+(?=\d)/, "").slice(0, MONEY_MAX_DIGITS);
  return digits;
}

// 数字だけの文字列を、カンマ区切りの表示用文字列にする（"120000" → "120,000"。空なら ""）
function formatMoney(digits) {
  return digits === "" ? "" : Number(digits).toLocaleString("ja-JP");
}

// 入力欄の値をカンマ区切りに整える。入力途中でも、カーソルが末尾へ飛ばないよう位置を保つ
function formatMoneyInput(el) {
  // カーソルより左にある「数字」の個数を覚えておき、整形後に同じ個数の数字の右へカーソルを戻す
  const caret = el.selectionStart === null ? el.value.length : el.selectionStart;
  const digitsBeforeCaret = parseMoney(el.value.slice(0, caret)).length;

  el.value = formatMoney(parseMoney(el.value));

  let pos = 0, seen = 0;
  while (pos < el.value.length && seen < digitsBeforeCaret) {
    if (/\d/.test(el.value.charAt(pos))) seen++;
    pos++;
  }
  try { el.setSelectionRange(pos, pos); } catch (e) { /* 一部の端末で未対応でも、入力自体には影響しない */ }
}

// 外注費支払率を返す。未設定・不正（null）の場合は null
function getOutsourceRate() {
  const rate = appConfig ? appConfig.outsourceRate : null;
  return (typeof rate === "number" && rate > 0) ? rate : null;
}

// 請求金額（数字だけの文字列）から、外注費の標準額（請求金額 × 外注費支払率、端数切り捨て）を返す。
// 請求金額が空、または支払率が未設定の場合は ""
function calcOutsourceFee(billingDigits) {
  const rate = getOutsourceRate();
  if (billingDigits === "" || rate === null) return "";
  // 小数（例：0.7 × 30 が 20.999… になる）の計算誤差で1円少なくならないよう、整数（BigInt）で計算する。
  // 支払率は小数第6位まで有効（0.7 → 700000 / 1000000）。BigInt の割り算は、正の数では切り捨てになる
  const rateScaled = BigInt(Math.round(rate * 1000000));
  return String(BigInt(billingDigits) * rateScaled / 1000000n);
}

// 請求金額の入力時：カンマ区切りに整え、外注費を自動入力（上書き）する
//   outsourceElId : 同じセットの外注費の入力欄のID
window.handleBillingInput = function(billingEl, outsourceElId) {
  formatMoneyInput(billingEl);
  if (getOutsourceRate() === null) return; // 支払率が未設定なら、外注費には触らない
  const outsourceEl = document.getElementById(outsourceElId);
  if (outsourceEl) outsourceEl.value = formatMoney(calcOutsourceFee(parseMoney(billingEl.value)));
};

// 外注費の入力時：カンマ区切りに整えるだけ（自動計算した金額から、ユーザーが自由に変更できる）
window.handleOutsourceInput = function(outsourceEl) {
  formatMoneyInput(outsourceEl);
};

// 外注費が「標準額（請求金額 × 支払率、端数切り捨て）」と異なるセットを返す（保存前の確認用）。
//   sets : [{ index, billing, outsource }]（billing・outsource は数字だけの文字列。空欄は ""）
//   戻り値：異なるセットに、標準額 expected を付けた配列。請求金額・外注費がともに空のセットは対象外
function findOutsourceMismatches(sets) {
  return sets
    .map(s => Object.assign({ expected: calcOutsourceFee(s.billing) }, s))
    .filter(s => getOutsourceRate() !== null && s.outsource !== s.expected);
}

// 外注費が標準額と異なるセットがあれば、確認ダイアログを出す。保存してよければ true、入力に戻るなら false
async function confirmOutsourceMismatches(sets) {
  const mismatches = findOutsourceMismatches(sets);
  if (mismatches.length === 0) return true;

  const yen = (digits) => digits === "" ? "（空欄）" : `${formatMoney(digits)}円`;
  const listHtml = mismatches.map(m => `
    <li style="margin-bottom:6px;">
      <strong>セット${m.index}</strong>：請求金額 ${yen(m.billing)}<br>
      標準額 ${yen(m.expected)} ／ 入力中の外注費 <strong>${yen(m.outsource)}</strong>
    </li>`).join("");

  const result = await Swal.fire({
    icon: 'warning',
    title: '外注費を確認してください',
    html: `<div style="text-align:left; font-size:15px;">
             外注費が「請求金額 × ${getOutsourceRate()}（端数切り捨て）」と異なるセットがあります。
             <ul style="padding-left:20px; margin:10px 0;">${listHtml}</ul>
             このまま保存しますか？
           </div>`,
    showCancelButton: true,
    confirmButtonText: 'このまま保存',
    cancelButtonText: '入力に戻る',
    // 新規登録モーダル（z-index:5000）やローダー（9999）より手前に表示する
    didOpen: () => { const c = Swal.getContainer(); if (c) c.style.zIndex = "10000"; }
  });
  return result.isConfirmed;
}

// =================================================================
// 工事予定・担当割当セットのHTML生成（編集フォーム用）
// レコードに実際に値が入っているセット番号だけ初期表示し、
// 「追加」ボタンで無制限にセットを増やせる。
// =================================================================
const editWorkCounts = {}; // record.No -> 現在表示中の最大セット番号

// 描画した時点で存在していた最大セット番号。
// 「×」で削除されたセットに空値を送り、シート・カレンダーから消すために使う
const editWorkInitialMax = {};

function getRecordWorkSetIndices(record) {
  const indices = new Set();
  Object.keys(record).forEach(k => {
    const m = k.match(/^工事内容(\d+)$/);
    if (m) indices.add(parseInt(m[1], 10));
  });
  return Array.from(indices).sort((a, b) => a - b);
}

function getRecordActiveWorkSetIndices(record) {
  const all = getRecordWorkSetIndices(record);
  // 金額は 0 の場合があるため、真偽値ではなく「空欄かどうか」で判定する
  const hasAmount = (v) => v !== undefined && v !== null && String(v) !== "";
  const active = all.filter(i => record[`工事内容${i}`] || record[`施工日${i}開始`] || record[`施工日${i}終了`] || record[`工事担当者${i}`]
    || hasAmount(record[`請求金額${i}`]) || hasAmount(record[`外注費${i}`]));
  return active.length ? active : [1];
}

// =================================================================
// 工事予定・担当割当セットの入力フォーム（新規登録・編集で共通）
// -----------------------------------------------------------------
// 「施工予定日（開始〜終了）」「工事内容」「工事担当者」の1セット分のHTMLを、
// 新規登録モーダルと案件の編集フォームの両方で、同じ見た目（新規登録の見た目）で生成する。
// セット数に上限は無い。追加・削除は、下の各ハンドラで行う。
// 新規登録と編集では「要素IDの付け方」だけが異なるため、IDは WORK_SET_ID_SCHEME で切り替える
// （保存処理 handleCreateSubmit / saveRecord がこのIDで値を読むため、変更時は両方を確認すること）。
// =================================================================
const WORK_SET_ID_SCHEME = {
  create: i => ({
    group: `addWorkGroup_${i}`,
    start: `newWorkStart_${i}`,
    end: `newWorkEnd_${i}`,
    startSpan: `newDaySpanStart_${i}`,
    endSpan: `newDaySpanEnd_${i}`,
    content: `newWorkContent_${i}`,
    contentNewGroup: `newWorkContentInputGroup_${i}`,
    contentNewInput: `newWorkContentInput_${i}`,
    workerUid: `new_${i}`,
    billing: `newWorkBilling_${i}`,
    outsource: `newWorkOutsource_${i}`
  }),
  edit: (recordNo, i) => ({
    group: `editWorkGroup_${recordNo}_${i}`,
    start: `editWorkStart_${recordNo}_${i}`,
    end: `editWorkEnd_${recordNo}_${i}`,
    startSpan: `editDaySpanStart_${recordNo}_${i}`,
    endSpan: `editDaySpanEnd_${recordNo}_${i}`,
    content: `editWorkContent_${recordNo}_${i}`,
    contentNewGroup: `newEditWorkContentGroup_${recordNo}_${i}`,
    contentNewInput: `newEditWorkContentInput_${recordNo}_${i}`,
    workerUid: `edit_${recordNo}_${i}`,
    billing: `editWorkBilling_${recordNo}_${i}`,
    outsource: `editWorkOutsource_${recordNo}_${i}`
  })
};

// 工事セット1つ分のHTMLを返す。
//   i                  : セット番号（1始まり）
//   isFirst            : 1セット目か（1セット目は「×」削除ボタンと区切り線を付けない）
//   ids                : WORK_SET_ID_SCHEME で作った要素ID一式
//   useNames           : trueなら name 属性を付ける（新規登録フォームの FormData 送信用）
//   removeOnclick      : 「×」ボタンのonclick（JS文字列）
//   contentOptionsHtml : 工事内容セレクトの <option> 一覧
//   values             : 初期値 { start, end, billing, outsource }（編集フォーム用。日付はyyyy-MM-dd形式、金額は数値または数字の文字列）
// セット番号ごとの色分けの種類数（番号が増えたら、この数で色を循環させる。CSS の .work-set-color-N と揃える）
const WORK_SET_COLOR_COUNT = 6;

function buildWorkSetFormHtml({ i, isFirst, ids, useNames, removeOnclick, contentOptionsHtml, values = {} }) {
  const nameAttr = (name) => useNames ? ` name="${name}"` : "";
  const start = values.start || "";
  const end = values.end || "";
  const billing = formatMoney(parseMoney(values.billing));     // 画面にはカンマ区切りで表示する
  const outsource = formatMoney(parseMoney(values.outsource));

  // セットの見分け方：①番号バッジ（色だけに頼らない） ②左の色帯＋薄い背景（style.css の .work-set-color-N）
  const colorClass = `work-set-color-${((i - 1) % WORK_SET_COLOR_COUNT) + 1}`;

  // 「×」は見出し行の右端に置く（1セット目は削除不可）
  const removeBtnHtml = isFirst ? '' : `
        <button type="button" class="work-set-remove" onclick="${removeOnclick}" title="このセットを削除">
          <span class="material-symbols-outlined">close</span>
        </button>`;

  return `
    <div id="${ids.group}" class="work-input-group work-set ${colorClass}">
      <div class="work-set-header">
        <span class="work-set-badge">セット ${i}</span>${removeBtnHtml}
      </div>

      <div class="form-group">
        <label>
          <span class="material-symbols-outlined" style="font-size: 18px;">calendar_month</span><span>施工予定日（開始〜終了）</span>
        </label>
        <div style="display:flex; align-items:flex-start; gap:6px;">
          <div style="flex:1;">
            <input type="date"${nameAttr(`施工日${i}開始`)} id="${ids.start}" value="${start}" onchange="handleWorkStartDateChange(this, '${ids.end}', '${ids.startSpan}', '${ids.endSpan}')" onclick="this.showPicker && this.showPicker();" style="width:100%; cursor:pointer;">
            <span id="${ids.startSpan}" style="font-size:12px; font-weight:bold; color:var(--primary);">${getWeekday(start)}</span>
          </div>
          <span style="color:#94a3b8; margin-top:10px;">〜</span>
          <div style="flex:1;">
            <input type="date"${nameAttr(`施工日${i}終了`)} id="${ids.end}" value="${end}" onchange="updateInputWeekday(this, '${ids.endSpan}')" onclick="this.showPicker && this.showPicker();" style="width:100%; cursor:pointer;">
            <span id="${ids.endSpan}" style="font-size:12px; font-weight:bold; color:var(--primary);">${getWeekday(end)}</span>
          </div>
        </div>
      </div>

      <!-- 工事内容と工事担当者は横一列（画面幅に関わらず1:1） -->
      <div class="form-row-2col">
        <div class="form-group">
          <label>
            <span class="material-symbols-outlined" style="font-size: 18px;">construction</span><span>工事内容</span> <span class="badge-required">必須</span>
          </label>
          <select${nameAttr(`工事内容${i}`)} id="${ids.content}" required style="width:100%;" onchange="toggleNewInput(this, '${ids.contentNewGroup}')">${contentOptionsHtml}</select>
          <div id="${ids.contentNewGroup}" style="display: none; margin-top: 2px;">
            <input type="text" id="${ids.contentNewInput}" placeholder="新規工事内容を入力" style="width:100%;">
          </div>
        </div>

        <div class="form-group">
          <label>
            <span class="material-symbols-outlined" style="font-size: 18px;">supervisor_account</span><span>工事担当者</span>
          </label>
          ${buildWorkerMultiSelectHtml(ids.workerUid, useNames ? `工事担当者${i}` : '')}
        </div>
      </div>

      <!-- 請求金額と外注費も横一列（1:1）。外注費は、請求金額の入力に合わせて自動入力され、変更もできる -->
      <div class="form-row-2col">
        <div class="form-group">
          <label>
            <span class="material-symbols-outlined" style="font-size: 18px;">payments</span><span>請求金額（円）</span>
          </label>
          <input type="text"${nameAttr(`請求金額${i}`)} id="${ids.billing}" value="${billing}" inputmode="numeric" autocomplete="off" placeholder="例：120,000" oninput="handleBillingInput(this, '${ids.outsource}')" style="width:100%; text-align:right;">
        </div>

        <div class="form-group">
          <label>
            <span class="material-symbols-outlined" style="font-size: 18px;">request_quote</span><span>外注費（円）</span>
          </label>
          <input type="text"${nameAttr(`外注費${i}`)} id="${ids.outsource}" value="${outsource}" inputmode="numeric" autocomplete="off" placeholder="請求金額から自動入力" oninput="handleOutsourceInput(this)" style="width:100%; text-align:right;">
        </div>
      </div>
    </div>
  `;
}

// 新規登録モーダル用：工事セット1つ分
function buildCreateWorkSetHtml(i, isFirst) {
  return buildWorkSetFormHtml({
    i: i,
    isFirst: isFirst,
    ids: WORK_SET_ID_SCHEME.create(i),
    useNames: true,
    removeOnclick: `removeCreateWorkField(${i})`,
    contentOptionsHtml: createOptionsHtml(appConfig.workContentList || [], "", "工事内容")
  });
}

// 編集フォーム用：工事セット1つ分（values: { content, start, end, billing, outsource }）
function buildEditWorkSetHtml(recordNo, i, values, isFirst) {
  return buildWorkSetFormHtml({
    i: i,
    isFirst: isFirst,
    ids: WORK_SET_ID_SCHEME.edit(recordNo, i),
    useNames: false,
    removeOnclick: `removeEditWorkField('${recordNo}', ${i})`,
    contentOptionsHtml: createOptionsHtml(appConfig.workContentList || [], values.content || "", "工事内容"),
    values: values
  });
}

// 「工事予定・担当割当」の領域（見出し＋セット一覧＋追加ボタン）。新規登録・編集で共通。
// 以前のカード枠（背景・罫線）は廃止し、各セットの色帯だけで区切る。
//   containerId : セット一覧を入れる要素のID（追加・削除時にここへ出し入れする）
//   bodyHtml    : 初期表示するセットのHTML
//   addOnclick  : 「追加」ボタンのonclick（JS文字列）
function buildWorkSetsPanelHtml({ containerId, bodyHtml, addOnclick }) {
  return `
    <div class="work-sets-panel">
      <div class="work-sets-title">
        <span class="material-symbols-outlined">engineering</span> 工事予定・担当割当
      </div>
      <div id="${containerId}">${bodyHtml}</div>
      <button type="button" class="btn work-set-add-btn" onclick="${addOnclick}">
        <span class="material-symbols-outlined">add_circle</span> 施工日・工事内容・担当を追加
      </button>
    </div>
  `;
}

// ---- 工事セットの「×」削除（新規登録・編集で共通） ----
// 押されたセットを消し、その後ろのセットを1つずつ前に詰める。
// （例：3つのうち2番目を消すと、3番目の内容が2番目の位置に上がり、最後の欄が無くなる。
//   セット番号は常に連続するため、保存処理（saveRecord・handleCreateSubmit）は変更不要。
//   保存時は、詰めた結果と、空になった最後の番号（空値）がGASへ送られ、シート・カレンダーが更新される）

// 画面に表示されている、指定番号のセットの入力値を読み取る
//   ids : WORK_SET_ID_SCHEME で作った要素ID一式
function readWorkSetValues(ids) {
  const el = (id) => document.getElementById(id);
  const startEl = el(ids.start);
  const endEl = el(ids.end);
  const contentSel = el(ids.content);
  const newContentInput = el(ids.contentNewInput);
  // 工事担当者は複数選択ウィジェットのhidden inputにカンマ区切りで入っている
  const workerHidden = el(`workerHiddenInput_${ids.workerUid}`);
  const billingEl = el(ids.billing);
  const outsourceEl = el(ids.outsource);

  return {
    start: startEl ? startEl.value : "",
    end: endEl ? endEl.value : "",
    content: contentSel ? contentSel.value : "",
    newContentText: newContentInput ? newContentInput.value : "",
    workers: workerHidden ? workerHidden.value : "",
    // 金額は画面の表示のまま（カンマ区切り）で受け渡す。詰め直しで外注費を再計算しないため、手で変えた外注費も保たれる
    billing: billingEl ? billingEl.value : "",
    outsource: outsourceEl ? outsourceEl.value : ""
  };
}

// 作り直したセットに、読み取っておいた入力値を入れる
function applyWorkSetValues(ids, values) {
  const el = (id) => document.getElementById(id);

  const startEl = el(ids.start);
  if (startEl) {
    startEl.value = values.start;
    updateInputWeekday(startEl, ids.startSpan);
  }
  const endEl = el(ids.end);
  if (endEl) {
    endEl.value = values.end;
    updateInputWeekday(endEl, ids.endSpan);
  }

  const contentSel = el(ids.content);
  if (contentSel) {
    contentSel.value = values.content;
    // 「(新規工事内容)」を選んで入力していた場合は、入力欄を開いて入力済みの文字も戻す
    if (values.content === "(新規工事内容)") {
      toggleNewInput(contentSel, ids.contentNewGroup);
      const newContentInput = el(ids.contentNewInput);
      if (newContentInput) newContentInput.value = values.newContentText;
    }
  }

  // 請求金額・外注費（外注費は自動計算せず、読み取っておいた値をそのまま戻す）
  const billingEl = el(ids.billing);
  if (billingEl) billingEl.value = values.billing;
  const outsourceEl = el(ids.outsource);
  if (outsourceEl) outsourceEl.value = values.outsource;

  // 工事担当者の複数選択ウィジェットは、作り直したHTMLに対して初期化し直す
  initWorkerMultiSelect(ids.workerUid, appConfig.userList, values.workers);
}

// 画面に実際に表示されているセット番号を、小さい順に返す
//   maxIndex : 調べる最大の番号
//   getIds   : 番号 → 要素ID一式 を返す関数
function getExistingWorkSetIndices(maxIndex, getIds) {
  const result = [];
  for (let i = 1; i <= maxIndex; i++) {
    if (document.getElementById(getIds(i).group)) result.push(i);
  }
  return result;
}

// 指定番号のセットを削除し、後ろのセットを1つずつ前に詰める。
//   removedIndex : 削除するセット番号
//   maxIndex     : 現在の最大のセット番号
//   getIds       : 番号 → 要素ID一式 を返す関数
//   rebuildGroup : (番号, 入力値) → その番号のセットを、入力値で作り直す関数
// 戻り値：削除できたら true（1つ目のセット、または存在しない番号は削除しない）
function removeWorkSetAt({ removedIndex, maxIndex, getIds, rebuildGroup }) {
  const existing = getExistingWorkSetIndices(maxIndex, getIds);
  const pos = existing.indexOf(removedIndex);
  if (pos <= 0) return false; // 見つからない、または先頭のセット（先頭は削除不可）

  // 1. 後ろのセットの入力値を、作り直す前に全部読み取っておく
  const following = existing.slice(pos + 1).map(i => readWorkSetValues(getIds(i)));

  // 2. 削除するセット以降を、「1つ後ろのセットの値」で作り直す（＝後ろが1つずつ前に詰まる）
  existing.slice(pos, existing.length - 1).forEach((i, n) => {
    rebuildGroup(i, following[n]);
  });

  // 3. 最後のセットの入力欄を消す
  const lastGroup = document.getElementById(getIds(existing[existing.length - 1]).group);
  if (lastGroup) lastGroup.remove();
  return true;
}

// ---- 新規登録モーダル：セットの追加・削除 ----

// 工事日程・内容・担当のセットを1つ追加する（上限なし）
window.showNextWorkField = function() {
  currentWorkCount++;
  const container = document.getElementById("dynamicWorkFieldsContainer");
  container.insertAdjacentHTML('beforeend', buildCreateWorkSetHtml(currentWorkCount, false));
  initWorkerMultiSelect(`new_${currentWorkCount}`, appConfig.userList, "");
};

// 押された番号のセットを削除する（1セット目は削除不可）。後ろのセットは1つずつ前に詰まる
window.removeCreateWorkField = function(removedIndex) {
  const getIds = (i) => WORK_SET_ID_SCHEME.create(i);

  const removed = removeWorkSetAt({
    removedIndex: removedIndex,
    maxIndex: currentWorkCount,
    getIds: getIds,
    rebuildGroup: (i, values) => {
      document.getElementById(getIds(i).group).outerHTML = buildCreateWorkSetHtml(i, false);
      applyWorkSetValues(getIds(i), values);
    }
  });
  if (!removed) return;

  // 番号は連続したまま1つ減る（送信処理は 1〜currentWorkCount を順に読むため）
  currentWorkCount--;
};

// ---- 編集フォーム：セット一覧の生成・追加・削除 ----

// 編集フォームの「工事予定・担当割当」枠のHTMLを返す（値の入っているセットだけ初期表示する）
function buildEditWorkFieldsContainerHtml(record) {
  const indices = getRecordActiveWorkSetIndices(record);
  editWorkCounts[record.No] = indices[indices.length - 1];
  editWorkInitialMax[record.No] = indices[indices.length - 1];

  const bodyHtml = indices.map((i, idx) => buildEditWorkSetHtml(record.No, i, {
    content: record['工事内容' + i] || '',
    start: parseDateForInput(record['施工日' + i + '開始']),
    end: parseDateForInput(record['施工日' + i + '終了']),
    billing: record['請求金額' + i],
    outsource: record['外注費' + i]
  }, idx === 0)).join('');

  return buildWorkSetsPanelHtml({
    containerId: `editWorkFieldsContainer_${record.No}`,
    bodyHtml: bodyHtml,
    addOnclick: `addEditWorkField('${record.No}')`
  });
}

// 編集フォーム内の工事担当者マルチセレクトを、記録済みの選択値で初期化する
function initEditWorkFieldSelections(record) {
  getRecordActiveWorkSetIndices(record).forEach(i => {
    const cWorkerCsv = record['工事担当者' + i] || '';
    initWorkerMultiSelect(`edit_${record.No}_${i}`, appConfig.userList, cWorkerCsv);
  });
}

window.addEditWorkField = function(recordNo) {
  editWorkCounts[recordNo] = (editWorkCounts[recordNo] || 1) + 1;
  const i = editWorkCounts[recordNo];
  const container = document.getElementById(`editWorkFieldsContainer_${recordNo}`);
  if (!container) return;
  container.insertAdjacentHTML('beforeend', buildEditWorkSetHtml(recordNo, i, {}, false));
  initWorkerMultiSelect(`edit_${recordNo}_${i}`, appConfig.userList, '');
};

// 押された番号のセットを削除する（1セット目は削除不可）。後ろのセットは1つずつ前に詰まる
window.removeEditWorkField = function(recordNo, removedIndex) {
  const getIds = (i) => WORK_SET_ID_SCHEME.edit(recordNo, i);
  const maxIndex = editWorkCounts[recordNo] || 1;

  const removed = removeWorkSetAt({
    removedIndex: removedIndex,
    maxIndex: maxIndex,
    getIds: getIds,
    rebuildGroup: (i, values) => {
      // 作り直しの時点で工事内容の選択状態が正しく出るよう、「(新規工事内容)」以外は値を渡す
      const content = values.content === "(新規工事内容)" ? "" : values.content;
      document.getElementById(getIds(i).group).outerHTML =
        buildEditWorkSetHtml(recordNo, i, { content: content, start: values.start, end: values.end, billing: values.billing, outsource: values.outsource }, false);
      applyWorkSetValues(getIds(i), values);
    }
  });
  if (!removed) return;

  // 追加ボタンで次に使う番号の基準を、実際に残っている最大の番号に合わせる
  const remaining = getExistingWorkSetIndices(maxIndex, getIds);
  editWorkCounts[recordNo] = remaining.length ? remaining[remaining.length - 1] : 1;
};

// 新規登録モーダル初期展開
window.openCreateModal = function(prefill) {
  document.getElementById("createModal").style.display = "flex";
  // モーダル本体を必ず一番上からスタートさせる（前回のスクロール位置を引き継がない）
  const modalBody = document.getElementById("createModalBody");
  if (modalBody) modalBody.scrollTop = 0;
  document.getElementById("createProjectForm").reset();
  document.getElementById("createSubmitBtn").disabled = false;
  selectedFilesMap["NEW_PROJECT"] = [];
  document.getElementById("createFileList").innerHTML = "";

  // 駐車場情報セクションを毎回閉じた状態から開始する（前回開いたままの状態を引き継がない）
  document.querySelectorAll("#createProjectForm .inner-accordion-details").forEach(el => { el.style.display = "none"; });
  document.querySelectorAll("#createProjectForm .inner-expand-icon").forEach(el => { el.style.transform = "rotate(0deg)"; });

  initSelectWithOptions("addMediaSelect", appConfig.mediaList || [], "受注媒体");
  initSelectWithOptions("addProjectTypeSelect", appConfig.projectTypeList || [], "案件種別");
  initSelectWithOptions("addClientSelect", appConfig.clientList, "発注元");

  // 工事予定・担当割当セットを1セット目だけにリセットしてから初期化する
  currentWorkCount = 1;
  document.getElementById("createWorkSetsPanel").innerHTML = buildWorkSetsPanelHtml({
    containerId: "dynamicWorkFieldsContainer",
    bodyHtml: buildCreateWorkSetHtml(1, true),
    addOnclick: "showNextWorkField()"
  });
  initWorkerMultiSelect('new_1', appConfig.userList, "");

  //  新規登録モーダル内の担当者マスタ展開（ヘルパー適用版）
  const staffSel = document.getElementById("addStaffSelect");
  staffSel.innerHTML = '<option value="">選択してください</option>';
  (appConfig.managerList || []).forEach(s => {
    const sName = getStaffName(s);
    if (sName) staffSel.innerHTML += `<option value="${escapeAttr(sName)}">${escapeHtml(sName)}</option>`;
  });
  staffSel.innerHTML += `<option value="(新規担当者)" style="color:var(--primary); font-weight:bold;">(新規担当者)</option>`;

  document.getElementById("newMediaInputGroup").style.display = "none";
  document.getElementById("newProjectTypeInputGroup").style.display = "none";
  document.getElementById("newClientInputGroup").style.display = "none";
  document.getElementById("newStaffInputGroup").style.display = "none";

  if (prefill) {
    // 案件コピー：入力途中データの復元はせず、空のフォームを「元の値」として記録してから、コピー内容を反映する
    DraftStore.attachCreateForm({ skipRestore: true });
    applyCreatePrefill(prefill);
  } else {
    // 前回の入力途中の内容があれば、復元する（08_draft_store.js）。フォームの初期化がすべて終わってから呼ぶこと
    DraftStore.attachCreateForm();
  }

  // 外部データの貼り付け連携：このモーダルを開いている間だけ有効化する
  window.addEventListener('paste', handleProjectPaste);
};

// =================================================================
// 案件コピー（案件一覧の「案件コピー」ボタン）
// -----------------------------------------------------------------
// 一覧に読み込み済みの案件データ（allRecordsCache）から、次の項目だけを新規登録画面へ反映する。
//   受注媒体・案件種別・発注元・案件名・施主名・施主名よみ・現場住所・現場緯度経度・
//   駐車場住所・駐車場緯度経度・延床面積・キーBOX・担当者・連絡先
// 工事セット・日付・システムID・メールID・添付ファイルはコピーしない。
// 登録（handleCreateSubmit）は通常の新規登録と同じ経路のため、サーバー側の変更は不要。
// =================================================================
window.copyRecord = function(recordNo) {
  const record = (allRecordsCache || []).find(r => String(r.No) === String(recordNo));
  if (!record) {
    Swal.fire({ icon: 'error', title: 'コピーできません', text: '案件データが見つかりません。一覧を更新してからもう一度お試しください。', confirmButtonText: '了解' });
    return;
  }
  // 新規登録画面に入力途中の内容がある場合は、置き換えてよいか確認する
  if (DraftStore.hasDraft('create') &&
      !window.confirm("新規登録の入力途中の内容があります。コピーした内容で置き換えますか？")) {
    return;
  }
  const prefill = {};
  ["受注媒体", "案件種別", "発注元", "案件名", "施主名", "施主名よみ", "現場住所", "現場緯度経度",
   "駐車場住所", "駐車場緯度経度", "延床面積", "キーBOX", "担当者", "連絡先"].forEach(k => {
    const v = record[k];
    prefill[k] = (v === undefined || v === null || v === "undefined" || v === "null") ? "" : String(v);
  });
  openCreateModal(prefill);
};

// セレクトに値を設定する。選択肢に無い値は追加してから選択する（「(新規…)」の手前に挿入）
function setSelectValueWithFallback_(selectEl, value) {
  if (!selectEl || !value) return;
  if (!Array.from(selectEl.options).some(o => o.value === value)) {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = value;
    const newOpt = Array.from(selectEl.options).find(o => o.value.indexOf("(新規") === 0);
    selectEl.insertBefore(opt, newOpt || null);
  }
  selectEl.value = value;
}

// openCreateModal の初期化が済んだあとに、コピー内容を新規登録フォームへ反映する
function applyCreatePrefill(p) {
  const el = (id) => document.getElementById(id);
  const setText = (id, v) => { const e = el(id); if (e) e.value = v || ""; };

  setSelectValueWithFallback_(el("addMediaSelect"), p["受注媒体"]);
  setSelectValueWithFallback_(el("addProjectTypeSelect"), p["案件種別"]);

  // 発注元 → 担当者の順（発注元を変えると担当者の選択肢が作り直されるため）
  setSelectValueWithFallback_(el("addClientSelect"), p["発注元"]);
  updateManagersByClient(p["発注元"], "addStaffSelect");
  setSelectValueWithFallback_(el("addStaffSelect"), p["担当者"]);

  setText("project_name", p["案件名"]);
  setText("client_name", p["施主名"]);
  setText("client_name_yomi", p["施主名よみ"]);
  setText("address", p["現場住所"]);
  setText("Latitude_longitude", p["現場緯度経度"]);
  setText("parking_address", p["駐車場住所"]);
  setText("parking_latlng", p["駐車場緯度経度"]);
  setText("room_area", p["延床面積"]);
  setText("key_box", p["キーBOX"]);
  setText("addPhoneInput", p["連絡先"]); // 担当者の選択による自動入力は行わず、コピー元の値をそのまま入れる

  // 駐車場情報に値がある場合は、折りたたみを開いておく
  if (p["駐車場住所"] || p["駐車場緯度経度"]) {
    const parkingHeader = Array.from(document.querySelectorAll("#createProjectForm .inner-accordion-summary"))
      .find(s => s.textContent.indexOf("駐車場情報") !== -1);
    if (parkingHeader) toggleInnerAccordion(parkingHeader);
  }
}

// 案件削除（管理者のみ。サーバー側でも管理者かどうかを確認している）
window.deleteRecord = async function(recordNo, rowNumber, btnEl) {
  if (!appConfig || !appConfig.isAdmin) return;
  const record = (allRecordsCache || []).find(r => String(r.No) === String(recordNo));
  const caseName = record ? record["案件名"] : "";

  const confirmed = await Swal.fire({
    icon: 'warning',
    title: '案件を削除しますか？',
    html: `<div style="text-align:left; font-size:15px;">
             <strong>No.${escapeHtml(recordNo)}　${escapeHtml(caseName)}</strong><br><br>
             ・カレンダーの予定をすべて削除します。<br>
             ・見積書は残ります（案件との紐付けと、案件フォルダのショートカットを外します）。<br>
             ・ファイル管理に登録されたファイルは、案件フォルダから出して、ファイル管理フォルダ直下へ移します。<br>
             ・案件フォルダは、残りのファイルごとDriveのゴミ箱へ移します。<br>
             ・案件は一覧に表示されなくなり、編集もできなくなります。<br><br>
             確認のため、案件No（${escapeHtml(recordNo)}）を入力してください。
           </div>`,
    input: 'text',
    showCancelButton: true,
    confirmButtonColor: '#ef4444',
    confirmButtonText: '削除する',
    cancelButtonText: 'やめる',
    inputValidator: (v) => String(v).trim() === String(recordNo) ? undefined : '案件Noが一致しません。'
  });
  if (!confirmed.isConfirmed) return;

  if (btnEl) btnEl.disabled = true;
  const loader = document.getElementById("initLoader");
  loader.style.display = "flex";
  document.getElementById("loaderText").textContent = "案件を削除中...（しばらくかかることがあります）";

  try {
    await Api.deleteRecord(rowNumber, recordNo);
    loader.style.display = "none";
    DraftStore.remove('edit:' + recordNo);
    allRecordsCache = (allRecordsCache || []).filter(r => String(r.No) !== String(recordNo));
    search(false); // 現在の検索条件のまま、一覧を描き直す
    showToast(`No.${recordNo} を削除しました。`);
  } catch (err) {
    loader.style.display = "none";
    if (btnEl) btnEl.disabled = false;
    console.error("❌ 案件削除エラー:", err);
    Swal.fire({
      icon: 'error',
      title: '削除できませんでした',
      html: `<strong>${escapeHtml(err.message)}</strong><br><br><small>途中まで処理済みの場合があります。もう一度実行すると、続きから処理します。</small>`,
      confirmButtonText: '了解'
    });
  }
};

window.closeCreateModal = function() {
  document.getElementById("createModal").style.display = "none";
  // 外部データの貼り付け連携：モーダルを閉じたら必ず無効化する
  window.removeEventListener('paste', handleProjectPaste);
};

// =================================================================
// 新規登録データ送信処理（完全自動ヨミ生成＆2段階レスポンス統合版）
// =================================================================
async function handleCreateSubmit(event) {
  event.preventDefault();
  const submitBtn = document.getElementById("createSubmitBtn");
  submitBtn.disabled = true; // 二重送信防止（連打対策）

  const form = event.target;
  const formData = new FormData(form);
  const payload = {};
  formData.forEach((value, key) => { payload[key] = value; });

  // -------------------------------------------------------------
  // 新規入力項目の取得・補正
  // 【ヨミ自動生成について】GAS側（updateMasterListGeneric・addClientStaffGroup）は
  // このisNewXxxのようなフラグには一切頼らず、マスタシートの既存データと照合して
  // 「本当に新規の値か」を自前で判定し、新規と判定した場合にのみヨミを自動生成する。
  // そのため、ここでは新規入力欄の値をpayloadへ差し替えるだけでよい。
  // -------------------------------------------------------------
  if (payload["受注媒体"] === "(新規受注媒体)") {
    payload["受注媒体"] = document.getElementById("newMediaInput").value.trim();
  }

  if (payload["案件種別"] === "(新規案件種別)") {
    payload["案件種別"] = document.getElementById("newProjectTypeInput").value.trim();
  }

  if (payload["発注元"] === "(新規発注元)") {
    payload["発注元"] = document.getElementById("newClientInput").value.trim();
  }

  if (payload["担当者"] === "(新規担当者)") {
    payload["担当者"] = document.getElementById("newStaffInput").value.trim();
  }

  // 工事担当者は複数選択ウィジェットのhidden inputに既にカンマ区切りで値が入っているため、
  // FormDataの時点で payload["工事担当者{i}"] に正しい値が入っている（追加の処理は不要）。
  for (let i = 1; i <= currentWorkCount; i++) {
    if (payload["工事内容" + i] === "(新規工事内容)") {
      payload["工事内容" + i] = document.getElementById(`newWorkContentInput_${i}`).value.trim();
    }
    // 施工予定日：終了日が開始日より前になっている場合は入れ替えて補正する
    const sVal = payload["施工日" + i + "開始"];
    const eVal = payload["施工日" + i + "終了"];
    if (sVal && eVal && eVal < sVal) {
      payload["施工日" + i + "開始"] = eVal;
      payload["施工日" + i + "終了"] = sVal;
    }
    // 請求金額・外注費：画面のカンマ区切りを外し、数字だけの文字列にする（空欄は ""）
    payload["請求金額" + i] = parseMoney(payload["請求金額" + i]);
    payload["外注費" + i] = parseMoney(payload["外注費" + i]);
  }

  // -------------------------------------------------------------
  // 検査日＋時刻の結合処理
  // -------------------------------------------------------------
  const inspectionDate = document.getElementById("newInspectionDate").value;
  const inspectionHour = document.getElementById("newInspectionHour").value;
  const inspectionMinute = document.getElementById("newInspectionMinute").value;

  if (inspectionDate) {
    if (inspectionHour !== "" && inspectionMinute !== "") {
      const cleanHour = String(inspectionHour).replace(/[^0-9]/g, '').padStart(2, '0');
      const cleanMinute = String(inspectionMinute).replace(/[^0-9]/g, '').padStart(2, '0');
      payload["検査日"] = `${inspectionDate}T${cleanHour}:${cleanMinute}`;
    } else {
      payload["検査日"] = inspectionDate;
    }
  } else {
    payload["検査日"] = "";
  }

  // -------------------------------------------------------------
  // 外注費の確認：外注費が「請求金額 × 外注費支払率（端数切り捨て）」と異なるセットがあれば、保存前に確認する。
  // （ローダーは画面全体を覆ってダイアログを隠すため、確認が済むまで表示しない）
  // -------------------------------------------------------------
  const amountSets = [];
  for (let i = 1; i <= currentWorkCount; i++) {
    amountSets.push({ index: i, billing: payload["請求金額" + i], outsource: payload["外注費" + i] });
  }
  if (!(await confirmOutsourceMismatches(amountSets))) {
    submitBtn.disabled = false; // 入力画面に戻る（入力内容はそのまま残る）
    return;
  }

  // -------------------------------------------------------------
  // 添付ファイルの準備
  // ※ チャンク分割方式（PDF等）はrowNumberが確定してから実行する必要があるため、
  //   ここではBase64化等の事前変換は行わず、選択されたファイルの一覧だけを保持しておく。
  // -------------------------------------------------------------
  const files = selectedFilesMap["NEW_PROJECT"] || [];
  const loader = document.getElementById("initLoader");

  loader.style.display = "flex";
  document.getElementById("loaderText").textContent = "新規案件を登録中...";

  // =================================================================
  // 送信は、端末へ記録してから行う（09_sync_queue.js）。
  //  ・1段目（シート追加）はその場で結果を待つ。入力内容の誤りなどの確定したエラーは、
  //    従来どおり画面に表示し、入力を直せるようにする。
  //  ・通信できない場合は、送信待ちとして端末に残し、通信が回復したら自動で送る。
  //  ・2段目（カレンダー・メール・マスタ）と添付ファイルは、キューが裏側で順に送る。
  //    再送でも二重登録にならないよう、キューが「リクエストID」を付けてサーバーへ送る。
  // =================================================================
  try {
    const fDataForSheetOnly = Object.assign({}, payload);
    delete fDataForSheetOnly.files;

    const outcome = await SyncQueue.submit({
      type: 'create',
      label: `新規：${fDataForSheetOnly["案件名"] || ""}`,
      stage: 'sheet',
      fData: fDataForSheetOnly,
      flags: { isNew: true },
      files: files
    });

    // 1. ローダー解除＆新規モーダルを閉じる
    loader.style.display = "none";
    if (typeof closeCreateModal === "function") closeCreateModal();

    // 2. 状態のクリア（送信内容は、端末内のキューに保存済み）
    selectedFilesMap["NEW_PROJECT"] = [];
    form.reset();
    DraftStore.remove('create');

    // 3. 軽量なトースト通知 ※2段目完了の通知が出るまで表示し続ける
    if (outcome.queued) {
      showToast("通信できないため、送信待ちにしました。通信が回復すると自動で登録します。");
    } else {
      showToast("データ登録が完了しました。その他カレンダー、ファイル登録等処理中...", false, true);
    }

  } catch (err) {
    // 確定したエラーのときも必ずローダーを消し、再入力できるようボタンを戻す（入力内容は残っている）
    loader.style.display = "none";
    console.error("❌ 新規登録エラー:", err);

    if (typeof Swal !== "undefined") {
      Swal.fire({
        icon: 'error',
        title: '登録エラーが発生しました',
        html: `<strong>${escapeHtml(err.message)}</strong><br><br><small>詳細はコンソール（F12）を確認してください</small>`,
        confirmButtonText: '了解'
      });
    }
  } finally {
    submitBtn.disabled = false;
  }
}

// =================================================================
// 詳細データ修正保存処理
// =================================================================
// =================================================================
// 編集フォームの入力値の収集・変更項目の判定（第2段階：変更した項目だけを送る）
// -----------------------------------------------------------------
// 【なぜ変更項目だけを送るか】
// 全項目を送ると、長時間オフラインだった端末が復帰して再送したとき、その間に他の人が更新した項目を
// 古い値で上書きしてしまう。そのため、フォームを開いた時点の値（baseline）と比べ、
// 変更した項目だけを送る。
// =================================================================

// 編集フォームの現在の入力値を、サーバーへ送る形（項目名 → 値）で集める
function collectEditFData(rNum) {
  const fData = {
    現場住所: document.getElementById(`現場住所_${rNum}`).value,
    現場緯度経度: document.getElementById(`現場緯度経度_${rNum}`).value.replace(/\s+/g, ""),
    駐車場住所: document.getElementById(`駐車場住所_${rNum}`).value,
    駐車場緯度経度: document.getElementById(`駐車場緯度経度_${rNum}`).value.replace(/\s+/g, ""),
    延床面積: document.getElementById(`延床面積_${rNum}`).value,
    キーBOX: document.getElementById(`キーBOX_${rNum}`).value,
    備考: document.getElementById(`備考_${rNum}`).value,
    システムID: document.getElementById(`システムID_${rNum}`).value,
    メールID: document.getElementById(`メールID_${rNum}`).value,
    上棟日: document.getElementById(`上棟日_${rNum}`).value,
    木工検査日: document.getElementById(`木工検査日_${rNum}`).value,
    着工日: document.getElementById(`着工日_${rNum}`).value,
    完成日: document.getElementById(`完成日_${rNum}`).value,
    引渡日: document.getElementById(`引渡日_${rNum}`).value
  };

  // 施主名・施主名よみ：画面の値をそのまま集める。
  //  ・施主名を変更し、よみが空欄 → GAS側で施主名から自動生成する
  //  ・施主名を変更せず、よみが空欄 → GAS側で既存のよみを変更しない
  const clientNameEl = document.getElementById(`施主名_${rNum}`);
  if (clientNameEl) {
    fData["施主名"] = clientNameEl.value;
  }
  const clientNameYomiEl = document.getElementById(`施主名よみ_${rNum}`);
  if (clientNameYomiEl) {
    fData["施主名よみ"] = clientNameYomiEl.value;
  }

  // 検査日＋時刻の結合
  const inspectionDate = document.getElementById(`検査日_${rNum}`).value;
  const inspectionHourSel = document.getElementById(`検査日時_${rNum}`);
  const inspectionMinuteSel = document.getElementById(`検査日分_${rNum}`);

  if (inspectionDate) {
    const hourVal = inspectionHourSel ? inspectionHourSel.value : "";
    const minuteVal = inspectionMinuteSel ? inspectionMinuteSel.value : "";

    if (hourVal && minuteVal) {
      const cleanHour = String(hourVal).replace(/[^0-9]/g, '').padStart(2, '0');
      const cleanMinute = String(minuteVal).replace(/[^0-9]/g, '').padStart(2, '0');
      fData["検査日"] = `${inspectionDate}T${cleanHour}:${cleanMinute}`;
    } else {
      fData["検査日"] = inspectionDate;
    }
  } else {
    fData["検査日"] = "";
  }

  // 工事日程・内容・担当者（セット数は無制限）
  // 描画時に存在したセット、または追加されたセットの大きい方まで処理する
  const initialMax = editWorkInitialMax[rNum] || 1;
  const maxWorkIndex = Math.max(editWorkCounts[rNum] || 1, initialMax);
  for (let i = 1; i <= maxWorkIndex; i++) {
    const startEl = document.getElementById(`editWorkStart_${rNum}_${i}`);
    const endEl = document.getElementById(`editWorkEnd_${rNum}_${i}`);
    if (!startEl) {
      // 「×」で削除されたセット：元々存在した番号なら空値を送り、
      // シートの値とカレンダー予定を消す（追加後すぐ削除した番号は送らない）
      if (i <= initialMax) {
        fData["施工日" + i + "開始"] = "";
        fData["施工日" + i + "終了"] = "";
        fData["工事内容" + i] = "";
        fData["工事担当者" + i] = "";
        fData["請求金額" + i] = "";
        fData["外注費" + i] = "";
      }
      continue;
    }

    let startVal = startEl.value;
    let endVal = endEl ? endEl.value : "";
    if (startVal && endVal && endVal < startVal) { // 開始・終了が逆転していたら入れ替えて補正
      const tmp = startVal; startVal = endVal; endVal = tmp;
    }
    fData["施工日" + i + "開始"] = startVal;
    fData["施工日" + i + "終了"] = endVal;

    const cSel = document.getElementById(`editWorkContent_${rNum}_${i}`);
    if (cSel.value === "(新規工事内容)") {
      fData["工事内容" + i] = document.getElementById(`newEditWorkContentInput_${rNum}_${i}`).value.trim();
    } else {
      fData["工事内容" + i] = cSel.value;
    }

    // 工事担当者は複数選択ウィジェットのhidden inputにカンマ区切りで格納されている
    const workerHidden = document.getElementById(`workerHiddenInput_edit_${rNum}_${i}`);
    fData["工事担当者" + i] = workerHidden ? workerHidden.value : "";

    // 請求金額・外注費：カンマを除いた数字だけの文字列で送る（空欄は ""）
    const amountIds = WORK_SET_ID_SCHEME.edit(rNum, i);
    const billingEl = document.getElementById(amountIds.billing);
    const outsourceEl = document.getElementById(amountIds.outsource);
    fData["請求金額" + i] = billingEl ? parseMoney(billingEl.value) : "";
    fData["外注費" + i] = outsourceEl ? parseMoney(outsourceEl.value) : "";
  }

  const staffSel = document.getElementById(`editStaffSelect_${rNum}`);
  if (staffSel && staffSel.value === "(新規担当者)") {
    fData["担当者"] = document.getElementById(`newEditStaffInput_${rNum}`).value.trim();
  } else if (staffSel) {
    fData["担当者"] = staffSel.value;
  }

  const phoneInput = document.getElementById(`editPhoneInput_${rNum}`);
  if (phoneInput) {
    fData["連絡先"] = phoneInput.value.trim();
  }

  return fData;
}

// フォームを開いた直後の値を記録する（05_search.js の描画ループから呼ばれる）。
// 失敗した場合は null を返し、保存時は全項目を送る（従来どおりの動作）。
function captureEditBaseline(rNum) {
  try {
    return collectEditFData(rNum);
  } catch (e) {
    console.warn("⚠️ 編集フォームの元の値を記録できませんでした（保存時は全項目を送ります）:", e);
    return null;
  }
}

// 現在の値（current）のうち、元の値（baseline）から変更された項目だけを返す。
// 工事セット（施工日開始・終了・工事内容・工事担当者・請求金額・外注費）は、1項目でも変更があれば、そのセットの6項目すべてを含める
// （サーバーは「工事内容N」の項目があるセット番号だけを処理するため）。
function diffEditFData(current, baseline) {
  if (!baseline) return Object.assign({}, current);

  const diff = {};
  const changedSets = new Set();
  Object.keys(current).forEach(key => {
    const before = baseline[key] === undefined ? "" : baseline[key];
    if (current[key] === before) return;
    diff[key] = current[key];
    const m = key.match(/^(?:施工日|工事内容|工事担当者|請求金額|外注費)(\d+)/);
    if (m) changedSets.add(m[1]);
  });

  changedSets.forEach(n => {
    ["施工日" + n + "開始", "施工日" + n + "終了", "工事内容" + n, "工事担当者" + n, "請求金額" + n, "外注費" + n].forEach(key => {
      if (current[key] !== undefined) diff[key] = current[key];
    });
  });
  return diff;
}

// 保存前の「外注費の確認」の対象にするセットを集める（編集フォーム用）。
// 今回の保存で請求金額または外注費を変更したセットだけが対象。
// （金額に触れていないセットは、過去に確認済みの金額のため、他の項目を直すたびに確認はしない）
//   current  : 現在の入力値（collectEditFData の結果）
//   baseline : フォームを開いた時点の入力値。無い場合（記録に失敗したとき）は、すべてのセットが対象
function collectChangedAmountSets(current, baseline) {
  const sets = [];
  Object.keys(current).forEach(key => {
    const m = key.match(/^請求金額(\d+)$/);
    if (!m) return;
    const n = m[1];
    const billing = current["請求金額" + n] || "";
    const outsource = current["外注費" + n] || "";
    const changed = !baseline
      || billing !== (baseline["請求金額" + n] || "")
      || outsource !== (baseline["外注費" + n] || "");
    if (changed) sets.push({ index: Number(n), billing: billing, outsource: outsource });
  });
  return sets;
}

window.saveRecord = async function(rNum, rowNumber, btnEl) {
  if (btnEl) btnEl.disabled = true; // 二重送信防止
  const loader = document.getElementById("initLoader");
  // ※ ローダーは画面全体を覆うため、外注費の確認ダイアログ（下）が済んでから表示する

  // 1. フォームデータの収集と、変更した項目の判定
  const itemEl = document.getElementById(`現場住所_${rNum}`)?.closest('.result-item');
  const fAll = collectEditFData(rNum);
  const fData = diffEditFData(fAll, itemEl ? itemEl._baselineFData : null);

  // 連絡先が、この案件の元の値から変更されたか（マスタの連絡先を上書きするかの判定に使う）
  const originalRecord = (allRecordsCache || []).find(r => r.rowNumber === rowNumber);
  const originalPhone = originalRecord ? String(originalRecord["連絡先"] || "").trim() : "";
  const phoneChanged = (fAll["連絡先"] !== undefined) && (fAll["連絡先"] !== originalPhone);

  // 添付ファイル：選択されたファイルの一覧をそのまま渡す（送信キューが、種別ごとの方式で送る）
  const files = selectedFilesMap[rNum] || [];
  const hasChanges = Object.keys(fData).length > 0;

  // 変更も添付ファイルも無い場合は、サーバーへ送らない
  if (!hasChanges && files.length === 0) {
    if (btnEl) btnEl.disabled = false;
    if (itemEl) itemEl.classList.remove('is-open');
    showToast("変更箇所はありませんでした。");
    return;
  }

  // 外注費の確認：今回、請求金額・外注費を変更したセットのうち、外注費が
  // 「請求金額 × 外注費支払率（端数切り捨て）」と異なるものがあれば、保存前に確認する
  const amountSets = collectChangedAmountSets(fAll, itemEl ? itemEl._baselineFData : null);
  if (!(await confirmOutsourceMismatches(amountSets))) {
    if (btnEl) btnEl.disabled = false; // 入力画面に戻る（入力内容はそのまま残る）
    return;
  }

  loader.style.display = "flex";
  document.getElementById("loaderText").textContent = "データを更新中";

  // =================================================================
  // 送信は、端末へ記録してから行う（09_sync_queue.js）。
  //  ・1段目（シート書き込み）はその場で結果を待つ。確定したエラーは、従来どおり画面に表示する。
  //  ・通信できない場合は、送信待ちとして端末に残し、通信が回復したら自動で送る。
  //  ・2段目（カレンダー同期・メール・マスタ）と添付ファイルは、キューが裏側で順に送る。
  //    再送でも二重処理にならないよう、キューが「リクエストID」を付けてサーバーへ送る。
  // =================================================================
  try {
    const outcome = await SyncQueue.submit({
      type: 'update',
      label: `No.${rNum}`,
      stage: hasChanges ? 'sheet' : 'files', // 変更が無く、添付ファイルだけの場合は、シートへ書き込まない
      rowNumber: rowNumber,
      expectedNo: rNum,
      fData: fData,
      flags: { phoneChanged: phoneChanged },
      files: files
    });

    // 1. ローダーを消して画面を解放
    loader.style.display = "none";

    // 2. UIの更新・元の画面（一覧）に戻す（再検索は挟まない）
    selectedFilesMap[rNum] = [];
    if (typeof renderFileList === 'function') renderFileList(rNum);
    if (btnEl) btnEl.disabled = false;
    if (itemEl) {
      itemEl.classList.remove('is-open');
      itemEl._baselineFData = fAll; // 次の保存では、今回送った内容を基準に、変更した項目を判定する
    }
    DraftStore.remove('edit:' + rNum); // 送信内容は端末内のキューに保存済みのため、入力途中のデータは不要

    // 3. 軽量なトースト通知 ※2段目完了の通知が出るまで表示し続ける
    if (outcome.queued) {
      showToast("通信できないため、送信待ちにしました。通信が回復すると自動で送信します。");
    } else if (outcome.sheetResult && outcome.sheetResult.isDataChanged === false) {
      showToast("変更箇所はありませんでした。");
    } else if (hasChanges) {
      showToast("データ登録が完了しました。その他カレンダー、ファイル登録等処理中...", false, true);
    }

  } catch (err) {
    // 確定したエラー（入力内容の誤り等）のときも、必ずローダーを消し、ボタンを戻す（入力内容は残っている）
    loader.style.display = "none";
    if (btnEl) btnEl.disabled = false;

    console.error("❌ シート書き込みエラー:", err);
    Swal.fire({
      icon: 'error',
      title: '保存エラーが発生しました',
      html: `<strong>${escapeHtml(err.message)}</strong><br><br><small>詳細はコンソール（F12）を確認してください</small>`,
      confirmButtonText: '了解'
    });
  }
};

// すべての処理（1段目＋2段目）完了後、ページをリロードせずに一覧データを裏で再取得し、
// 現在の検索条件を保ったまま一覧をリアルタイムに最新化する。完了したらトースト通知で知らせる。
async function refreshListAfterAllProcessing() {
  try {
    allRecordsCache = await Api.loadAllRecords();
    // 現在の絞り込み条件を維持したまま再描画（search()はDOM上の現在のフィルタ値を読んで再描画する）
    // 保存後の自動更新であり、ユーザーが自ら検索した訳ではないため画面はスクロールさせない
    search(false);
    showToast("最新の情報を一覧に反映しました。");
  } catch (e) {
    console.error("❌ 一覧の自動更新に失敗しました:", e);
    showToast("一覧の自動更新に失敗しました。お手数ですが検索ボタンを押して最新化してください。", true);
  }
}

// =================================================================
// 📋 外部データの貼り付け連携（新規登録モーダル専用）
// -----------------------------------------------------------------------
// 【スコープ限定について】
// 以前は window 全体に常時貼り付けイベントを張っていたが、新規登録モーダルを
// 開いていない場面（検索キーワード欄への通常のペースト等）でも常に発火し、
// 貼り付けた文字列がたまたまJSONとして解釈できる場合に意図せず反応してしまう
// リスクがあった。そのため、新規登録モーダルを開いている間だけ
// （openCreateModal〜closeCreateModalの間だけ）リスナーを有効にする方式に変更した。
// =================================================================
async function handleProjectPaste(e) {
  const text = (e.clipboardData || window.clipboardData).getData('text');
  try {
    const data = JSON.parse(text);
    // フィールドマッピング定義
    const fieldMapping = {
      'システムID': 	       'system_id',
      'メールID': 		   'property_id',
      '受注媒体': 		   'addMediaSelect',
      '案件種別': 		   'addProjectTypeSelect',
      '発注元': 		       'addClientSelect',
      '担当者': 		       'addStaffSelect',
      '案件名': 		       'project_name',
      '施主名': 		       'client_name',
	  '施主名よみ': 	   	   'client_name_yomi',
      '住所': 		       'address',
      '現場緯度経度': 	　 'Latitude_longitude',
      '専有面積・延床面積': 'room_area',
      'キーBOX': 		   'key_box',
      '上棟日':            'upper_house_date',
      '木工検査日':         'wood_inspection_date',
      '着工日': 		       'construction_start_date',
      '完成日': 		       'completion_date',
      '引渡日': 		       'delivery_date',
      '備考': 		       'remarks'
    };
    // 日付フィールドのリスト
    const dateFields = ['上棟日', '木工検査日', '着工日', '完成日', '引渡日'];
    // マッピングを元にデータを流し込み
    Object.entries(data).forEach(([key, value]) => {
      const targetId = fieldMapping[key];
      if (!targetId) return;

      const inputElement = document.getElementById(targetId);
      if (!inputElement) return;

      let processedValue = value;

      // 日付処理
      if (dateFields.includes(key) && value) {
        processedValue = formatDateToYYYYMMDD(value);
      }
      // 発注元の括弧内抽出
      if (key === '発注元' && value) {
        processedValue = extractTextInParentheses(value);
      }

      inputElement.value = processedValue;
      inputElement.dispatchEvent(new Event('input', { bubbles: true }));
      inputElement.dispatchEvent(new Event('change', { bubbles: true }));
    });

    alert('データを各入力欄に展開しました！');
  } catch (err) {
    // JSONではない場合は通常のブラウザ挙動に任せる
  }
}

/** 日付をyyyy-mm-dd形式に変換 */
function formatDateToYYYYMMDD(dateValue) {
  if (!dateValue) return '';
  const dateStr = String(dateValue).trim();
  // すでにyyyy-mm-dd形式の場合
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr;
  }
  // 日本語の日付フォーマット（例：2024年1月15日）
  const japaneseMatch = dateStr.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (japaneseMatch) {
    const year = japaneseMatch[1];
    const month = String(japaneseMatch[2]).padStart(2, '0');
    const day = String(japaneseMatch[3]).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  // スラッシュ形式（例：2024/1/15）
  const slashMatch = dateStr.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (slashMatch) {
    const year = slashMatch[1];
    const month = String(slashMatch[2]).padStart(2, '0');
    const day = String(slashMatch[3]).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  // その他の形式はそのまま返す
  return dateValue;
}

/** 新規関数：括弧内のテキストを抽出 */
function extractTextInParentheses(text) {
  if (!text) return '';
  const textStr = String(text).trim();
  // 「（）」または「()」の両方に対応
  const match = textStr.match(/[（(]([^）)]+)[）)]/);
  if (match && match[1]) {
    return match[1].trim();
  }
  // 括弧がない場合はそのまま返す
  return textStr;
}
