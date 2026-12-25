# Reqster

Firefox・Chromeで使える、ローカル保存型のAPIクライアント拡張です。専用タブからリクエストを送り、レスポンスを確認できます。日本語・英語のUIを切り替えられます。

## 導入

### Chrome

1. `artifacts/reqster-chrome-0.1.1.zip` を展開します。
2. `chrome://extensions` を開き、「デベロッパーモード」を有効にします。
3. 「パッケージ化されていない拡張機能を読み込む」で、展開したフォルダを選びます。
4. ツールバーの拡張機能メニューから **Reqster** をクリックします。

ビルド済みの `dist/chrome` も直接読み込めます。

### Firefox

1. `artifacts/reqster-firefox-0.1.1.zip` を展開します。
2. `about:debugging#/runtime/this-firefox` を開きます。
3. 「一時的なアドオンを読み込む」で、展開先の `manifest.json` を選びます。
4. ツールバーの拡張機能メニューから **Reqster** をクリックします。

ビルド済みの `dist/firefox/manifest.json` も利用できます。一時インストールはFirefox終了時に解除されます。通常インストールにはMozillaの署名が必要です。Firefoxの対応下限は140です。最新の実測バージョンと検証範囲は [検証記録](docs/verification.md) を参照してください。

## 使い方

- メソッドとHTTP / HTTPS URLを指定し、「送信」を押します。初回は接続先のアクセス権限を確認します。権限はスキームとホスト単位で、ポートを限定しません。
- クエリとヘッダーは行ごとに編集・無効化できます。同名クエリも送れます。URLに直接書いたクエリには、行で指定した値が追加されます。
- 本文はJSON、テキスト、URLエンコード、multipartフォームに対応します。multipartでは行を「ファイル」に切り替えて添付します。GET / HEADには本文を送りません。
- 認証は「なし」「Basic」「Bearer」から選びます。Basic / Bearerを選ぶと、ヘッダー欄のAuthorizationより認証欄を優先します。
- 「設定」でCookie利用とタイムアウトを変更できます。Cookieは初期状態で無効です。有効時にはCookieの送信・保存が行われる場合があります。
- 環境メニューの歯車から環境と変数を作り、`{{baseUrl}}/users` のように参照します。未定義変数があると送信しません。変数は再帰展開せず、JSON本文内の値も文字列としてそのまま置換するため、必要なJSONエスケープを指定してください。
- リクエストをコレクションに保存できます。「複製」は別IDの編集中リクエストを作ります。必要に応じて保存してください。
- 履歴には直近100件のリクエストと結果概要が残ります。履歴から開いたリクエストは新しいリクエストとして保存できます。

レスポンスはステータス・所要時間・受信本文バイト数と、取得できるヘッダー・本文を表示します。時間には本文の読み取りを含み、サイズは圧縮転送量ではなく読み取った本文のサイズです。整形／原文を切り替え、コピー・テキストダウンロードできます。

## 保存とプライバシー

保存先はブラウザプロファイル内の `storage.local` です。同期・解析・外部プロキシは利用せず、リクエストは拡張から指定先へ直接送信します。

- 自動履歴にはBasic / Bearer認証情報、本文、フォームの値、秘密指定の値、名前から機密と分かるクエリ・ヘッダーの値を残しません。フォームは項目名だけが残ります。URLのユーザー情報とフラグメントも除外します。以前のバージョンの履歴に残るフォームの値は、更新後に最初に開いたときに空にします。それ以外の値は書き換えないため、不要な履歴は「履歴を消去」で削除してください。
- `authorization`、`cookie`、`token`、`secret`、`password`、`passwd`、`pwd`、`api_key`、`credential`、`signature`、`session`、`jwt` を含む名前と、`key`、`code`、`sig`、`sid` を単語として含む名前（`access_key`、`country_code` など）は機密値として扱います。それ以外の機密クエリ・ヘッダーと、保存するリクエストの機密フォーム値は、行の「秘密情報」を有効にしてください。
- URLのパスや独自名の直書きクエリに含まれる秘密値を自動判別することはできません。秘密値は環境変数で参照するか、秘密指定した行に入力してください。
- 保存時の「秘密情報も保存する」は初期状態で無効です。無効のときは認証情報、JSON・テキスト本文、機密値を除いて保存し、それ以外のフォーム値は残します。有効にしたときだけ、除いた値も保存します。保存データは暗号化しません。
- 環境変数は秘密指定の有無にかかわらず保存します。「秘密情報」は入力を伏せ字にする設定です。
- 添付ファイルとレスポンス本文は保存しません。保存済みのmultipartリクエストを開いたときは、ファイルを選び直してください。
- ストレージ書き込みが失敗すると画面に表示します。秘密情報を取り除いて保存した場合、編集中の画面には元の入力が残りますが、次に開くと除外後の内容になります。

## 制限

- レスポンス本文は5 MiBまで表示し、超過時は読み取りを止めます。ダウンロードも取得済みの部分のみです。
- JSONの整形表示は1 MiBまでです。それを超えるか、入れ子が深く整形後の文字数が大きくなりすぎる場合は、原文を表示します。
- ホスト名に `*` を含むURLには送信できません。
- HTTPエラーはレスポンスとして表示します。ネットワーク失敗には自動再試行しません。
- リダイレクトは追跡しません。最終URLを直接指定してください。
- ブラウザが管理するCookie、Host、Content-Lengthなどのヘッダーは手動指定できません。証明書エラーの無視にも対応しません。
- Cookieは通常プロファイルのコンテキストを利用します。SameSite、Cookieの分離、ブラウザの設定に従い、任意サイトのログイン状態を必ず再利用できるわけではありません。Firefoxコンテナ選択とCookie編集はありません。
- HTMLレスポンスは実行せず、テキストとして表示します。バイナリレスポンスはUTF-8テキスト表示の対象です。
- タブを閉じると通信と未保存の編集内容は失われます。複数タブで同時に保存する使い方は避けてください。

## 開発

Node.js 24とnpmを使用します。

```sh
npm ci
npm test
npm run build
```

ビルドは型チェック後に `dist/chrome`、`dist/firefox` と `artifacts/reqster-*-0.1.1.zip` を生成します。ランタイムのコードとスタイルはすべてZIP内に含まれます。

```sh
npm run dev
```

画面プレビューは `http://127.0.0.1:5173` で、同じ端末からだけ開けます。別の端末から見るときだけ、待ち受けるアドレスを自分で指定して `DEV_HOST=<アドレス> npm run dev:remote` を実行します。そのアドレスに届く端末はすべて接続できるため、信頼できるネットワークだけで使い、終わったら止めてください。プレビューでは送信・保存を無効にしています。通信や権限の動作確認には、ビルドを拡張として読み込んでください。

```sh
npm run format:check
npm run check
npm run setup:browsers
npm run test:e2e:firefox
npm run test:e2e:chrome
```

LinuxのE2EではFirefox / GeckodriverとChrome for Testing / ChromeDriverを使います。Chromeの権限ダイアログにはXvfb、Python 3、libX11、libXtstが必要です。ブラウザのシステムライブラリ、`tar`、`unzip` も必要です。ブラウザは新規の一時プロファイルで起動します。内部テストAPIはループバックのみで待ち受けます。

`FIREFOX_BINARY`、`GECKODRIVER`、`CHROME_BINARY`、`CHROMEDRIVER` で実行ファイルを変更できます。ChromeDriverのリモート接続には `CHROMEDRIVER_URL`、コンテナ内の拡張パスには `CHROME_EXTENSION_PATH` を指定します。このワークスペースの検証ではネイティブARM64版を使用します。

## 構成

- `src/model.ts`：バージョン付き保存型と秘密情報の除外
- `src/request.ts`：変数展開、リクエスト生成、上限付きレスポンス読み取り
- `src/api.ts`：ブラウザ権限・ローカル保存
- `src/main.tsx` / `src/i18n.ts`：画面と日英メッセージ
- `scripts/build.mjs`：ブラウザ別manifestとZIP生成
- `scripts/e2e.mjs`：拡張を読み込むブラウザE2E

ストア公開、Firefox署名、Postman / HAR / cURL取り込み、OAuthフロー、WebSocketはこのバージョンには含まれません。

## GitHub Actionsとリリース

`main`へのpush・Pull Request・手動実行では、整形確認、型チェック、単体テスト、ビルド、配布物検査を行い、別のジョブで、作成したZIPを両ブラウザのE2Eで確認します。ZIPとSHA-256チェックサムは、Actionsの `release-packages` artifactから30日間ダウンロードできます（E2Eの成否にかかわらず残ります）。実測ブラウザ情報と画面キャプチャは `test-evidence` に14日間保持します。

リリースは `vX.Y.Z` タグのpushで公開します。版番号は `package.json` を基準に、manifest・ZIP名・E2Eの読み込み先へ共通で反映します。タグ、`package.json`、`package-lock.json` の版番号が一致しない場合や、テストが失敗した場合は公開しません。

```sh
npm version patch --no-git-tag-version
npm run format:check
npm test
npm run build
npm run release:prepare
git add package.json package-lock.json
git commit -m "chore: bump release version"
# package.jsonが0.1.1の場合
git tag -a v0.1.1 -m "Reqster v0.1.1"
git push origin main v0.1.1
```

初回の `0.1.0` は版番号を上げず、コミット済みの状態で `v0.1.0` をタグ付けします。公開ジョブは、E2Eの成功後に作成ジョブの成果物をそのまま使い、チェックサムを再検査してから下書きReleaseへ添付し、すべて揃った後に公開します。公開済みの同名Releaseは上書きしません。公開途中で失敗した場合は残った下書きと実行ログを確認してください。

Releaseには以下を添付します。

- `reqster-chrome-X.Y.Z.zip`
- `reqster-firefox-X.Y.Z.zip`（未署名・一時読み込み用）
- `SHA256SUMS`

Firefoxの署名やブラウザストアへの提出は自動化していません。
