// =====================================================================
// 03_api_auth.js ― GAS通信・ログイン・起動処理
// ---------------------------------------------------------------------
// Vercel経由のGAS通信（apiCall / Api）、ログイン・ログアウト、起動時の初期化（initializeApp）。
// ページ読み込み時の起動処理（DOMContentLoaded）もここにある。
// 読み込み順：index.html の <script> タグの順（01 → 07）。通常の<script>のため、
// 各ファイルで宣言した変数・関数は、他のファイルからそのまま参照できる。
//
// 【起動時の表示（2通り）】
//   ・ログインボタンを押したとき … 全画面の「ログイン認証中...」を出す（従来どおり）。
//   ・保存済みのログイントークンで起動したとき … 全画面のローダーは出さず、画面の枠（ヘッダー・検索欄・
//     一覧の読み込み中のカード）だけを先に出す。この間は操作できない状態にする（inert）。
//   どちらも、認証は loadAppDataMaster の1回で行う（トークン検証とマスタ取得を兼ねる）。
//   ※ 先に出すのは枠だけ。ユーザー名・マスタ（発注元などの選択肢）は、サーバーの応答（認証済み）を受けてから表示する。
//   ※ 案件データ（一覧）の読み込みは、保存済みのトークンでの起動では、認証と同時に始める（待ち時間を短くするため）。
//     サーバーは、案件データの要求でもトークンを検証する。無効なら、データは返らない。
//     受け取ったデータはメモリに置くだけで、認証が通る（操作できる状態になる）まで、画面には出さない。
//     ログインボタンからの起動は、ID・パスワードの認証が2回走らないよう、認証が済んでから始める。
//     端末に保存して先に見せることはしない。
// =====================================================================

// 利用中にログインの有効期限が切れた・無効化された場合の処理。
// 保存済みのトークンを破棄し（次に開いた時にログイン画面になる）、案内を出してOKで再読み込みする。
// ※ 呼び出し元（保存処理など）も続けて自分のエラー表示を出すことがあるが、SweetAlert2は同時に1つしか
//   表示できないため、後から出た同じ趣旨の表示に置き換わるだけで、重なることはない。
async function handleAuthExpired(message) {
  if (!isAppInitialized || isHandlingAuthExpired) return;
  isHandlingAuthExpired = true;
  localStorage.removeItem('app_login_token');
  const result = await Swal.fire({
    icon: 'info',
    title: '再ログインが必要です',
    text: message || 'ログインの有効期限が切れました。再度ログインしてください。',
    confirmButtonText: 'OK'
  });
  if (result.isConfirmed) window.location.reload();
}

// 自動で再試行してよいaction（同じリクエストを2回送っても、結果が変わらないもの）。
// 登録・更新・アップロードは、再送すると二重登録・二重の通知メールになるため含めない
// （通信が遅いだけで、サーバー側は処理済みのことがある）。
//   ・loadAppDataMaster … 読み取り（ログイン時は、使われなかったトークンが1つ残るだけ）
//   ・loadAllRecords    … 読み取り
//   ・logout            … 2回実行しても同じ
//   ・initChunkedUpload … 案件フォルダの確保と、uploadIdの発行だけ
//   ・uploadChunk       … サーバー側で、同じ番号のチャンクを置き換える作りにしている（05_添付ファイル.js）
const RETRY_SAFE_ACTIONS = new Set([
  'loadAppDataMaster', 'loadAllRecords', 'logout', 'initChunkedUpload', 'uploadChunk',
  // 外注費管理の読み取り（保存・取消は再送すると二重になり得るため含めない）
  'outsourceBootstrap', 'outsourceMonthList', 'outsourceFindDays', 'outsourceDayGet', 'outsourceLinkMap'
]);

async function apiCall(action, payload = {}, retriesLeft = RETRY_SAFE_ACTIONS.has(action) ? 2 : 0) {
  // （トークン・ID/パスワードの付与、fetch、resData のエラー判定は変更なし）
  const token = localStorage.getItem('app_login_token');
  if (token) {
    payload.token = token;
  } else {
    payload.loginId = sessionStorage.getItem('app_login_id');
    payload.password = sessionStorage.getItem('app_login_password');
  }

  try {
    const response = await fetch("/api/gas", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        action: action,
        payload: payload
      })
    });
    if (!response.ok) {
      const httpError = new Error(`HTTPエラー! ステータス: ${response.status}`);
      httpError.httpStatus = response.status; // 送信キューが、再送してよいエラーか判断するために使う
      throw httpError;
    }
    const resData = await response.json();
    if (resData.status === "error") {
      // サーバーが認証エラーの種類（code）を返した場合は、呼び出し側で判別できるよう保持する
      const businessError = new Error(resData.message);
      businessError.code = resData.code || "";
      throw businessError;
    }
    return resData.data;
  } catch (err) {
    // 通信エラー：HTTPエラー、または fetch 自体の失敗（TypeError）
    const isCommunicationError = err.message.startsWith("HTTPエラー") || err.name === "TypeError";
    if (isCommunicationError) err.isCommunicationError = true; // 送信キューが、通信エラーを判別するために使う

    if (isCommunicationError && retriesLeft > 0) {
      console.warn(`⚠️ ${action}: 通信エラーのため再試行します（残り${retriesLeft}回）: ${err.message}`);
      await new Promise(r => setTimeout(r, 1200));
      return apiCall(action, payload, retriesLeft - 1);
    }
    if (isCommunicationError && !RETRY_SAFE_ACTIONS.has(action)) {
      // 再送していないため、サーバー側で処理が実行済みの可能性がある。二重に実行しないよう、確認を促す
      err.message += "\n処理はサーバー側で実行されている可能性があります。一覧を更新して結果を確認してから、必要であれば再度お試しください。";
    }
    if (err.code === 'AUTH_EXPIRED') handleAuthExpired(err.message);
    throw err;
  }
}
// =================================================================
// 🔌 GAS通信の集約レイヤー（Api）
// -----------------------------------------------------------------------
// これまでは各所で apiCall("アクション名", {...}) を直接呼び出しており、
// アクション名の文字列や送信パラメータの形をコード中に何度も手書きしていた
// （例："loadAllRecords" というスペルミスをしても実行時までエラーに気づけない、
//  同じAPIへの呼び出し方が呼び出し箇所ごとに微妙に違う、GAS側の仕様が変わった際に
//  修正箇所を探すのが大変、等）。
// このApiオブジェクトは、GASの各アクション（doPost内のswitch文の各case）に対応する
// 名前付きメソッドをまとめたものであり、実際の通信はこれまで通りapiCall()が担う
// （＝GAS側・Vercel側の実装や通信方式は一切変更していない、呼び出し方を整理しただけ）。
// 今後、新しいGASアクションを追加する場合はここにメソッドを1つ足すだけでよい。
// =================================================================
const Api = {
  // ---- 認証・マスタ ----
  loadAppDataMaster: () => apiCall("loadAppDataMaster"),
  logout: (token) => apiCall("logout", { token }),

  // ---- 案件データ 読み込み ----
  loadAllRecords: (payload = {}) => apiCall("loadAllRecords", payload),

  // ---- 案件データ 登録・更新 ----
  // requestId：再送でも同じ値を送り、サーバー側で二重処理を防ぐ（09_sync_queue.js が付与する）
  createRecordSheetOnly: (fData, requestId) => apiCall("createRecordSheetOnly", { fData, requestId }),
  updateRecordSheetOnly: (fData, rNum, expectedNo, requestId) => apiCall("updateRecordSheetOnly", { fData, rNum, expectedNo, requestId }),
  processBackgroundTasks: (fData, rNum, flags, expectedNo, requestId) => apiCall("processBackgroundTasks", { fData, rNum, flags, expectedNo, requestId }),

  // ---- 案件の削除（管理者のみ。サーバー側でも権限を確認している） ----
  deleteRecord: (rNum, expectedNo) => apiCall("deleteRecord", { rNum, expectedNo }),

  // ---- 添付ファイル（チャンク分割アップロード） ----
  uploadbox: (rowNumber, filesData) => apiCall("uploadbox", { rowNumber, filesData }),
  // uploadId：ファイルごとにフロントが発行し、再送・再開でも同じ値を送る（省略時はサーバーが発行）
  initChunkedUpload: (rowNumber, fileName, uploadId) => apiCall("initChunkedUpload", { rowNumber, fileName, uploadId }),
  uploadChunk: (rowNumber, uploadId, chunkIndex, base64Chunk) => apiCall("uploadChunk", { rowNumber, uploadId, chunkIndex, base64Chunk }),
  finalizeChunkedUpload: (rowNumber, uploadId, totalChunks, fileName, fileType, mimeType) =>
    apiCall("finalizeChunkedUpload", { rowNumber, uploadId, totalChunks, fileName, fileType, mimeType }),

  // ---- 外注費管理（日当制）。GAS側は 13_外注費管理.js ----
  outsourceBootstrap: () => apiCall("outsourceBootstrap"),
  // closing=true … 20日締めの期間（前月21日〜当月20日）で取得する。省略は暦月
  outsourceMonthList: (month, closing) => apiCall("outsourceMonthList", { month, closing: !!closing }),
  outsourceFindDays: (workerId, date) => apiCall("outsourceFindDays", { workerId, date }),
  // 複数の担当者をまとめて確認する（一括登録用）。戻り値：{ byWorker: { 担当者ID: [同じ日の記録...] } }
  outsourceFindDaysBulk: (workerIds, date) => apiCall("outsourceFindDays", { workerIds, date }),
  // 1日分（担当者＋作業日）の取得
  outsourceDayGet: (workerId, date) => apiCall("outsourceDayGet", { workerId, date }),
  // payload：{ original（更新のとき）, date, workerId（一括登録は workerIds）, dailyWage, payStatus, payDate, note, cases: [{ rowId, no, sets: [{ content, billing, fee }] }], requestId, expectedUpdatedAt }
  outsourceDaySave: (payload) => apiCall("outsourceDaySave", payload),
  outsourceDayCancel: (workerId, date, expectedUpdatedAt) => apiCall("outsourceDayCancel", { workerId, date, expectedUpdatedAt }),
  outsourceLinkMap: () => apiCall("outsourceLinkMap"),
};

async function fetchAppEnvConfig() {
  try {
    const response = await fetch("/api/config");
    const data = await response.json();
    if (!response.ok || data.error) {
      throw new Error(data.error || "設定値の取得に失敗しました");
    }
    appEnvConfig = data;
  } catch (err) {
    console.error("❌ /api/config の取得に失敗しました:", err);
    // 失敗してもアプリ自体は継続させる（共有ボタンだけが使えなくなる程度に留める）
    appEnvConfig = null;
  }
}

// -------------------------------------------------------------
// 【共有ボタンの処理】
// 【方針転換】以前はviewKey（閲覧用一時トークン）をGASに発行して
// もらい、案件共有アプリ側のログインを省略する仕組みだったが、
// 「共有する」操作と「案件を見る」操作を分離する設計に変更した。
// 今はGAS通信を一切行わず、案件共有アプリの共有方法選択ページ
// （share.html）を、tokenだけ渡して新しいタブで開くだけのシンプルな
// 処理になっている（GAS通信が無いため、ポップアップブロック対策の
// ための「先に空タブを開く」工夫も不要）。
// -------------------------------------------------------------
function openShareApp(shareToken, shareAppDomain) {
  const url = `https://${shareAppDomain}/share.html?token=${encodeURIComponent(shareToken)}`;
  window.open(url, "_blank");
}

document.addEventListener("DOMContentLoaded", async () => {
  // 保存済みのトークンがあるときは、画面の枠を先に出す（/api/config の取得を待つ間も、白い画面にしないため）
  const savedToken = localStorage.getItem('app_login_token');
  if (savedToken) enterBootState();
  await fetchAppEnvConfig();
  initializeInspectionTimeSelects();
  if (savedToken) {
    initializeApp();
  } else {
    document.getElementById("initLoader").style.display = "none";
    document.getElementById("loginScreen").style.display = "flex";
    // Enterキーでのログインは<form onsubmit>が処理するため、keypressの個別登録は不要
    // （以前は両方が発火し、ログイン処理・GAS通信が二重に走っていた）
  }
  document.getElementById("searchValue").addEventListener("keydown", function(e) {
    if (e.key === "Enter") search();
  });

  window.addEventListener("scroll", handleScroll);
});

function togglePasswordVisibility() {
  const passwordInput = document.getElementById("loginPasswordInput");
  const eyeIcon = document.getElementById("eyeIcon");

  if (passwordInput.type === "password") {
    // パスワードを表示する
    passwordInput.type = "text";
    eyeIcon.textContent = "visibility"; //  通常の目のアイコンに変化
  } else {
    // パスワードを非表示（伏せ字）にする
    passwordInput.type = "password";
    eyeIcon.textContent = "visibility_off"; //  斜線付きの目のアイコンに変化
  }
}

async function handleLoginSubmit(e) {
  if (e && e.preventDefault) {
      e.preventDefault();
  }
  const id = document.getElementById("loginIdInput").value.trim();
  const pw = document.getElementById("loginPasswordInput").value.trim();
  if (!id || !pw) return showToast("IDとパスワードを入力してください。", true);
  const btn = document.getElementById("loginBtn");
  btn.disabled = true; btn.textContent = "認証中...";
  localStorage.removeItem('app_login_token'); // 念のため古いトークンをクリアしてからID/パスワードでログインする
  sessionStorage.setItem('app_login_id', id);
  sessionStorage.setItem('app_login_password', pw);
  document.getElementById("loginScreen").style.display = "none";
  await initializeApp(true); // ログインボタンからの起動：全画面の「ログイン認証中...」を出す
}

// =================================================================
// 🔗 GAS側マスタデータをフロント用の形へ変換して反映する
// -----------------------------------------------------------------------
// 【背景】以前は「添付ファイル種別マスタ（FILE_TYPES_DEF）」と
// 「受注媒体ごとのURLパターン（MEDIA_LINK_MAP_FRONT）」を、GAS側の定義
// （00_設定_共通ユーティリティ.js の FILE_TYPES、07_カレンダー連携.js の
// MEDIA_LINK_MAP）と全く同じ内容でこのファイルにも別途ハードコードしており、
// 「片方だけ更新して不整合になる」事故のリスクを抱えていた。
// 今後はGAS側から届いた値をこの関数でそのまま展開するだけにし、
// マスタの実体はGAS側の1箇所だけで管理する。
// loadAppDataMaster()を呼ぶたびに（初回ログイン時・新規/更新保存後の
// バックグラウンド再取得時）必ずこの関数も合わせて呼ぶこと。
// =================================================================
function applySharedMasterData(data) {
  // 添付ファイル種別マスタ：GASからは配列 [{id, name, keywords}, ...] で届くため、
  // 既存コード（FILE_TYPES_DEF[code].name 等）がそのまま使える「idをキーにしたオブジェクト」へ変換する
  const fileTypesArray = Array.isArray(data.fileTypes) ? data.fileTypes : [];
  const newFileTypesDef = {};
  fileTypesArray.forEach(t => {
    if (t && t.id) newFileTypesDef[t.id] = { name: t.name, keywords: t.keywords || [] };
  });
  FILE_TYPES_DEF = newFileTypesDef;

  // 受注媒体ごとのURLパターン：GAS側と全く同じ形（{ 媒体名: { prefix } }）で届くため、そのまま反映する
  MEDIA_LINK_MAP_FRONT = (data.mediaLinkMap && typeof data.mediaLinkMap === 'object') ? data.mediaLinkMap : {};
}

// =================================================================
// 起動時の「枠だけ先に表示」（保存済みのトークンで起動したとき）
// -----------------------------------------------------------------------
// ・操作できないよう inert を付ける（キーボード操作・タップとも無効。認証前に、検索などが動かないようにするため）
// ・ユーザー名のボタン（userLogoutLabel）は、認証が済むまで、これまでどおり非表示のまま
// ・一覧の領域には、読み込み中のカードを出す。認証後は空に戻す（一覧は、これまでどおり検索ボタンで表示する）
// =================================================================

// 起動時に先に出す、読み込み中のカードの数
const BOOT_SKELETON_CARD_COUNT = 3;

/** 一覧の領域に出す「読み込み中のカード」のHTMLを作る */
function buildBootSkeletonCardsHtml() {
  const cardHtml = '<div class="skeleton-card" aria-hidden="true">'
    + '<div class="skeleton-bar skeleton-bar-title"></div>'
    + '<div class="skeleton-bar skeleton-bar-sub"></div>'
    + '</div>';
  return cardHtml.repeat(BOOT_SKELETON_CARD_COUNT);
}

/** 画面の枠だけを先に出す。2回呼んでも、同じ状態になる */
function enterBootState() {
  const mainApp = document.getElementById("mainApp");
  mainApp.classList.add("app-booting");
  mainApp.setAttribute("inert", "");
  document.getElementById("searchCount").innerHTML = LOADING_MESSAGE_HTML; // 05_search.js の共通の表示
  document.getElementById("results").innerHTML = buildBootSkeletonCardsHtml();
  mainApp.style.display = "block";
}

/**
 * 認証が済んだので、操作できる状態に戻す。
 * ・一覧の領域は、空に戻す（一覧は、これまでどおり検索ボタンで表示する）
 * ・件数欄：案件データがまだ読み込み中なら「読み込み中...」を残す（完了時に loadAllRecordsInBackground が消す）。
 *   読み込み済みなら空にする。読み込みに失敗していた場合の案内は、そのまま残す
 * 枠を先に出していないとき（ログインボタンからの起動）は、何もしない。
 */
function leaveBootState() {
  const mainApp = document.getElementById("mainApp");
  if (!mainApp.classList.contains("app-booting")) return;
  mainApp.classList.remove("app-booting");
  mainApp.removeAttribute("inert");
  document.getElementById("results").innerHTML = "";

  const countDiv = document.getElementById("searchCount");
  if (recordsLoadingPromise) {
    countDiv.innerHTML = LOADING_MESSAGE_HTML;
  } else if (countDiv.innerHTML.includes("読み込み中")) {
    countDiv.innerHTML = "";
  }
}

/** 起動時の認証に失敗したとき。先に出した枠を片付けて、非表示に戻す */
function abortBootState() {
  leaveBootState();
  document.getElementById("mainApp").style.display = "none";
}

// isLoginAttempt … ログインボタンから呼ぶときだけ true（全画面の「ログイン認証中...」を出す）。
//                  保存済みのトークンでの起動は false（枠だけ先に表示し、全画面のローダーは出さない）
async function initializeApp(isLoginAttempt = false) {
  const loader = document.getElementById("initLoader");
  if (isLoginAttempt) {
    loader.style.display = "flex";
    document.getElementById("loaderText").textContent = "ログイン認証中...";
  } else {
    enterBootState(); // 通常は DOMContentLoaded で出し済み。他から呼ばれた場合に備えて、ここでも確実に出す
    // 保存済みのトークンでの起動：認証（下の loadAppDataMaster）と同時に、案件データの読み込みも始める。
    // ・案件データの要求でも、サーバーがトークンを検証する。無効なら、データは返らずエラーになる
    // ・受け取ったデータは allRecordsCache に置くだけ。認証が通るまで、画面には出さない（枠は inert のまま）
    // ・認証に失敗したときは、画面を再読み込みするため、受け取ったデータは残らない
    // ・失敗は loadAllRecordsInBackground の中でログ・件数欄に出すため、ここでは握りつぶす（未処理のエラーにしない）
    loadAllRecordsInBackground().catch(() => {});
  }
  try {
    // ① まずログイン認証を兼ねるマスタデータ取得のみを待つ。ここが通ればログイン成功。
    const data = await Api.loadAppDataMaster();
    appConfig = data;
    applySharedMasterData(data);
    if (data.loginUser) {
      document.getElementById("userDisplayLabel").textContent = `👤${data.loginUser}`;
    }
    // 🔐 ID/パスワードでの認証が成功した場合、サーバーから新しいログイントークンが返ってくる。
    //   これを保存し、代わりにID/パスワードは（ログイン処理の一時保持用に入れていたものを）直ちに削除する。
    //   以後の通信はこのトークンのみで行われ、パスワードそのものはブラウザに残らない。
    if (data.token) {
      localStorage.setItem('app_login_token', data.token);
    }
    sessionStorage.removeItem('app_login_id');
    sessionStorage.removeItem('app_login_password');
    initSelectWithOptions("filterClient", data.clientList, "発注元", "すべて");

    // 検索フィルター：工事内容・工事担当者（複数選択トグル）を初期化
    document.getElementById("filterWorkContentContainer").innerHTML = buildFilterMultiSelectHtml("filterWorkContent", "工事内容を選択");
    initWorkerMultiSelect("filterWorkContent", data.workContentList || [], "");
    document.getElementById("filterWorkerContainer").innerHTML = buildFilterMultiSelectHtml("filterWorker", "工事担当者を選択");
    initWorkerMultiSelect("filterWorker", data.userList || [], "");
    document.getElementById("filterManagerContainer").innerHTML = buildFilterMultiSelectHtml("filterManager", "担当者を選択");
    initWorkerMultiSelect("filterManager", data.managerList || [], "");

    // ② 認証が完了した時点で、案件データの読み込み完了を待たずにすぐメイン画面を表示する
    loader.style.display = "none";
    document.getElementById("mainApp").style.display = "block";
    isAppInitialized = true; // 以後の認証エラーは、handleAuthExpired で処理する
    // ログインが成功してメイン画面が出たら、ユーザー表示ラベル（兼ログアウトボタン）を表示する
    const logoutBtn = document.getElementById("userLogoutLabel");
    if (logoutBtn) logoutBtn.style.display = "flex";

    // 端末内に保存してある入力途中のデータ・未送信のデータを読み込む（一覧の描画より前に行う）
    await DraftStore.loadAll();
    await SyncQueue.loadAll();

    // 保存済みのトークンでの起動なら、先に出していた枠を、操作できる状態に戻す。
    // 端末内のデータを読み込んだ後に戻すのは、案件データが先に届いていても、一覧の描画（検索）がそれより前に動かないようにするため
    leaveBootState();

    // ③ 案件データはメイン画面表示をブロックせず、裏側で読み込む
    //    保存済みのトークンでの起動では、認証と同時に読み込みを始めている（上記）。
    //    ログインボタンからの起動は、ID・パスワードの認証が2回走らないよう、認証が済んでから始める
    if (isLoginAttempt) loadAllRecordsInBackground().catch(() => {});
    SyncQueue.kick(); // 未送信のデータがあれば、続きから送る

  } catch (err) {
    // 1. ローダーと、先に出していた画面の枠を非表示にする
    loader.style.display = "none";
    abortBootState();
    // 2. await を使ってユーザーがOKを押すのを待つ
    await Swal.fire({
      title: err.code === 'AUTH_EXPIRED' ? '再ログインが必要です' : 'ログインに失敗しました。',
      text: err.message,
      icon: err.code === 'AUTH_EXPIRED' ? 'info' : 'error',
      confirmButtonColor: '#ef4444',
      confirmButtonText: 'OK'
    });
    // 【互換性のための後片付け】以前のバージョンではID/パスワードをlocalStorageに
    // 保存していたため、旧バージョンから移行してきた利用者の端末に残っている
    // 可能性がある古い値も念のため消しておく（新バージョンではsessionStorageのみ使用）。
    localStorage.removeItem('app_login_id');
    localStorage.removeItem('app_login_password');
    localStorage.removeItem('app_login_token');
    sessionStorage.removeItem('app_login_id');
    sessionStorage.removeItem('app_login_password');
    // 3. ユーザーがOKを押した後にリロードが走る
    window.location.reload();
  }
}

window.handleLogout = async function() {
  const result = await Swal.fire({
    title: 'ログアウトしますか？',
    text: "ログイン情報をクリアして最初の画面に戻ります。",
    icon: 'question',                // 質問マークのアイコン
    showCancelButton: true,          // キャンセルボタンを表示
    confirmButtonColor: '#ef4444',   // ログアウトボタンの色（赤）
    cancelButtonColor: '#64748b',    // キャンセルボタンの色（グレー）
    confirmButtonText: 'ログアウト',
    cancelButtonText: 'キャンセル'
  });

  // 「ログアウト」ボタンを押した場合のみ、以下の処理が走ります
  if (result.isConfirmed) {
    // 未送信のデータがある場合は、ログアウトで失われることを確認する
    if (SyncQueue.hasJobs()) {
      const warn = await Swal.fire({
        icon: 'warning',
        title: '未送信のデータがあります',
        text: 'ログアウトすると、未送信のデータは破棄されます。ログアウトしますか？',
        showCancelButton: true,
        confirmButtonColor: '#ef4444',
        confirmButtonText: '破棄してログアウト',
        cancelButtonText: 'やめる'
      });
      if (!warn.isConfirmed) return;
    }
    // 共用端末に顧客情報が残らないよう、端末内の下書き・未送信データを削除する
    await DraftStore.clearAll();
    await SyncQueue.clearAll();

    // 1. フォームの入力欄をクリア
    const idInput = document.getElementById("loginIdInput");
    const passInput = document.getElementById("loginPasswordInput");
    if (idInput) idInput.value = "";
    if (passInput) passInput.value = "";

    // 2. ユーザー表示ラベル（兼ログアウトボタン）を隠す
    const logoutBtn = document.getElementById("userLogoutLabel");
    if (logoutBtn) logoutBtn.style.display = "none";

    // 3. サーバー側のトークンも確実に失効させる（漏洩時の悪用防止のため、
    //    ブラウザ側だけでなくGAS側のホワイトリストからもトークンを消す）
    const tokenToRevoke = localStorage.getItem('app_login_token');
    if (tokenToRevoke) {
      try {
        await Api.logout(tokenToRevoke);
      } catch (revokeErr) {
        // 失効APIが失敗しても、ローカルの情報は必ず消してログアウト自体は完了させる
        console.error("❌ サーバー側トークンの失効に失敗しました:", revokeErr);
      }
    }

    // 4. ブラウザに記憶されている自動ログイン用の情報を完全に削除
    // （app_login_id/app_login_passwordは現在sessionStorageのみで使うが、
    //   旧バージョンのlocalStorageに残っている可能性も考慮し両方消しておく）
    localStorage.removeItem('app_login_id');
    localStorage.removeItem('app_login_password');
    localStorage.removeItem('app_login_token');
    sessionStorage.removeItem('app_login_id');
    sessionStorage.removeItem('app_login_password');

    // 5. すべてをクリアした状態で画面をリロード
    window.location.reload();
  }
};