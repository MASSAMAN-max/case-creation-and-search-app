// =====================================================================
// 11_back_manager.js ― Androidの「戻る」操作の管理（共通ファイル）
// ---------------------------------------------------------------------
// 【目的】
// スマホで「戻る」ボタン（左下）を誤って押しても、アプリが終了しないようにする。
// 戻るを押すと、いま前面にあるものを1つだけ閉じる。何も開いていないトップ画面では、何も起きない
// （アプリは終了しない。ホームボタンでバックグラウンドへ移動できる）。
//
// 【しくみ】
// ・このアプリは、画面の切り替えを「表示・非表示」だけで行い、URL・履歴を使っていない。
//   そのため、戻るを押すと履歴が無く、アプリがそのまま終了していた。
// ・そこで、履歴に「番人（ガード）」を1つだけ積んでおく。
//   戻るを押すと、番人が1つ消えるだけで、アプリは終了しない。
//   そのとき popstate が発生するので、①番人を積み直し ②前面のものを1つ閉じる、を行う。
// ・「前面のもの」は、register() で登録した一覧（レイヤー）を、登録順（先に登録した方が前面）に調べて決める。
//   ※ 画面ごとに履歴を積む方式ではないので、履歴と実際の画面がずれることはない。
//
// 【他のアプリで使い回すとき】
// 1. このファイルをそのままコピーして、index.html で読み込む。
// 2. 下の「案件管理アプリ用の登録」の部分だけを、そのアプリの画面（モーダル等）に合わせて書き換える。
//    「共通の部分」（BackManager）は変更しない。
//
// 【レイヤーの書き方】 BackManager.register({ name, isOpen, close, blocking })
//   name     … 名前（調査用）
//   isOpen   … 開いていれば true を返す関数
//   close    … 閉じる関数（Promise を返してもよい）
//   blocking … true にすると、開いている間は戻るを無視する（処理中の表示など。close は不要）
//
// 【注意】
// ・ブラウザの仕様で、画面を一度もタップしていない状態では、番人が有効にならない場合がある。
//   そのため、最初のタップ・キー入力のときに番人を積んでいる。
// ・アプリ側から終了させることはできない（PWAの制約）。終了はホーム画面から行う。
// =====================================================================

// ---------------------------------------------------------------------
// 共通の部分（アプリが変わっても変更しない）
// ---------------------------------------------------------------------
const BackManager = (function () {
  const GUARD_KEY = "__backManagerGuard"; // 番人の履歴に付ける目印
  const layers = [];                      // 登録されたレイヤー（先頭ほど前面）
  let armed = false;                      // 番人を積んだか

  /** レイヤーを登録する。先に登録したものほど前面（先に閉じる）として扱う */
  function register(layer) {
    layers.push(layer);
  }

  /** 履歴に番人を1つ積む（同じURLなので、画面や表示は変わらない） */
  function pushGuard() {
    try {
      history.pushState({ [GUARD_KEY]: true }, "", location.href);
    } catch (err) {
      console.warn("BackManager: 履歴を追加できませんでした", err);
    }
  }

  /** 最初のタップ・キー入力のときに、番人を1回だけ積む */
  function arm() {
    if (armed) return;
    armed = true;
    ["pointerdown", "touchstart", "keydown"].forEach(type => {
      document.removeEventListener(type, arm, true);
    });
    pushGuard();
  }

  /** 戻るが押されたときの本処理：前面のレイヤーを1つだけ閉じる。何も開いていなければ何もしない */
  async function handleBack() {
    for (const layer of layers) {
      let open = false;
      try {
        open = !!layer.isOpen();
      } catch (err) {
        console.warn("BackManager: 開閉の判定に失敗しました:", layer.name, err);
      }
      if (!open) continue;

      if (layer.blocking) return; // 処理中などは、戻るを無視する
      try {
        await layer.close();
      } catch (err) {
        console.warn("BackManager: 閉じる処理に失敗しました:", layer.name, err);
      }
      return; // 1回の戻るで閉じるのは、1つだけ
    }
  }

  window.addEventListener("popstate", function (e) {
    if (!armed) return;
    // 番人自身に進んだとき（「進む」操作など）は何もしない
    if (e.state && e.state[GUARD_KEY]) return;
    pushGuard();  // 先に番人を積み直す（次の戻るでも終了しないようにする）
    handleBack();
  });

  ["pointerdown", "touchstart", "keydown"].forEach(type => {
    document.addEventListener(type, arm, true);
  });

  return { register: register };
})();

// ---------------------------------------------------------------------
// 案件管理アプリ用の登録（アプリごとに書き換える部分）
// ・上にあるものほど前面。戻るを押すと、開いている一番上のものだけが閉じる。
// ・閉じる処理は、各ボタンが使っている既存の関数をそのまま呼ぶ（新しい閉じ方は作らない）。
// ---------------------------------------------------------------------
(function registerAnkenLayers() {
  /** 指定IDの要素が、いま表示されているか（要素が無ければ false） */
  function isShown(id) {
    const el = document.getElementById(id);
    return !!el && getComputedStyle(el).display !== "none";
  }

  // ① 確認・エラーのダイアログ（SweetAlert2）。閉じると「キャンセル」扱いになる
  BackManager.register({
    name: "ダイアログ",
    isOpen: () => typeof Swal !== "undefined" && Swal.isVisible(),
    close: () => Swal.close()
  });

  // ② 起動中・保存中などの全画面の読み込み表示。処理を止めないよう、戻るは無視する
  BackManager.register({
    name: "全画面の読み込み表示",
    blocking: true,
    isOpen: () => {
      const mainApp = document.getElementById("mainApp");
      return isShown("initLoader") || (!!mainApp && mainApp.classList.contains("app-booting"));
    }
  });

  // ③ 外注費の入力画面で「保存中」の間。保存を止めないよう、戻るは無視する
  BackManager.register({
    name: "外注費入力の保存中",
    blocking: true,
    isOpen: () => isShown("osEditorBusy")
  });

  // ④ 担当者の複数選択ドロップダウン（開いているもの。「選択」ボタンと同じ closeWorkerDropdown で閉じる）
  BackManager.register({
    name: "担当者の選択リスト",
    isOpen: () => Array.from(document.querySelectorAll(".multi-select-dropdown"))
      .some(el => getComputedStyle(el).display !== "none"),
    close: () => {
      document.querySelectorAll(".multi-select-dropdown").forEach(el => {
        if (getComputedStyle(el).display === "none") return;
        closeWorkerDropdown(el.id.replace("workerDropdown_", "")); // 04_form_parts.js
      });
    }
  });

  // ⑤ 外注費の入力・編集画面。入力中の内容が消えるため、確認してから閉じる
  BackManager.register({
    name: "外注費の入力画面",
    isOpen: () => isShown("osEditor"),
    close: async () => {
      const result = await Swal.fire({
        icon: "warning",
        title: "入力画面を閉じますか？",
        text: "入力中の内容は保存されません。",
        showCancelButton: true,
        confirmButtonColor: "#ef4444",
        confirmButtonText: "閉じる",
        cancelButtonText: "編集を続ける"
      });
      if (result.isConfirmed) osCloseEditor(); // 10_outsource.js
    }
  });

  // ⑥ 外注費管理画面（全画面）
  BackManager.register({
    name: "外注費管理画面",
    isOpen: () => isShown("osScreen"),
    close: () => osCloseScreen() // 10_outsource.js
  });

  // ⑦ 新規案件の登録モーダル（入力途中の内容は DraftStore が端末に保存している）
  BackManager.register({
    name: "新規案件の登録",
    isOpen: () => isShown("createModal"),
    close: () => closeCreateModal() // 07_record_form.js
  });

  // ⑧ 展開中の案件カード（修正フォームはカードの中にある）。開いているカードをすべて閉じる
  BackManager.register({
    name: "展開中の案件カード",
    isOpen: () => !!document.querySelector(".result-item.is-open"),
    close: () => {
      document.querySelectorAll(".result-item.is-open").forEach(item => item.classList.remove("is-open"));
    }
  });
})();
