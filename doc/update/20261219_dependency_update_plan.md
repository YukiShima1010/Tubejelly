# 依存関係アップデート計画

**日時:** 2026-12-19  
**対象プロジェクト:** tubejelly v3.1.1  
**ブランチ:** `chore/update-dependencies-20261219`

---

## 概要

依存パッケージのマイナー/パッチアップデートを実施し、メジャーアップデート対象（`music-metadata` 12 → 13）および TypeScript デュアルコンパイラ構成の継続判断を行う。

---

## フェーズ1: マイナー/パッチアップデート（完了済み）

以下のパッケージを最新のマイナー/パッチバージョンに更新した。

| パッケージ | 更新前 | 更新後 | 種別 |
|---|---|---|---|
| `@types/node` | 26.6.6 | 26.6.12 | patch |
| `tsx` | 4.23.15 | 4.23.16 | patch |
| `@typescript-eslint/eslint-plugin` | 8.73.0 | 8.76.0 | minor |
| `@typescript-eslint/parser` | 8.73.0 | 8.76.0 | minor |
| `eslint` | 10.15.0 | 10.17.0 | minor |
| `@typescript/native` (`npm:typescript`) | 7.0.2 | 7.1.2 | minor |

### チェック結果（フェーズ1）

- ✅ `pnpm typecheck` (`tsc --noEmit -p tsconfig.test.json`): 通過
- ✅ `pnpm lint` (`eslint src extension`): 通過
- ✅ `pnpm build` (`tsc && cp -r src/config dist/config`): 通過
- ✅ `pnpm peers check`: peer dependency 警告なし（解消済み）

**コード変更:** 不要（破壊的変更なし）

---

## フェーズ2: メジャーアップデートおよび構成の検討

### 1. `music-metadata` (12.7.0 → 13.6.1)

#### 影響分析

- **動作環境:** `music-metadata@13.6.1` の `engines` は `node >= 20`（本プロジェクトは `>=22.0.0`、実行環境 `v22.23.4`）で要件を満たす。
- **コード内の参照箇所:** `src/` / `extension/` / `scripts/` / `Dockerfile` のいずれにも import・参照なし（音声メタデータ処理は `src/utils/metadata.ts` および `src/utils/fileManager.ts` で `node-id3` を使用）。
- **コード変更範囲:** なし。

#### 判断

- **実施する**（`^12.7.0` → `^13.6.1`）。
- 参照箇所がないため破壊的変更による影響はなく、安全に更新可能。

> [!NOTE]
> `music-metadata` は現在コードベース内で未使用のため、今後の整理で依存関係からの削除を検討してもよい。今回はアップデートタスクの範囲に従い更新のみ行う。

### 2. TypeScript デュアルコンパイラ構成（`@typescript/native` + `@typescript/typescript6`）

#### 現状確認

`@typescript-eslint/typescript-estree@8.76.0` の `peerDependencies`:

```json
{
  "tsrs": ">=7.1.0-beta.tsrs2",
  "typescript": ">=4.8.4 <6.1.0",
  "@typescript/native": "npm:typescript@>=7.1.0-dev.20261009.1 || >=7.1.0-beta <7.1.0-dev"
}
```

#### 判断

- **デュアルコンパイラ構成を維持する**（単一パッケージへの統一は見送り）。
- `@typescript-eslint` v8.76.0 が依然として `typescript: ">=4.8.4 <6.1.0"` を要求しているため、`typescript` の `@typescript/typescript6@6.0.2` エイリアスは必要。
- 一方で `@typescript/native` を `7.1.2` に更新したことで、peer dependency の警告は解消された。

---

## フェーズ2実施手順

1. `music-metadata` を `^13.6.1` に更新（`pnpm add music-metadata@^13.6.1`）
2. `pnpm typecheck` / `pnpm lint` / `pnpm build` / `pnpm test` の通過確認
3. 本ドキュメントに実施結果を追記
4. コミット・プッシュし、PR を作成

---

## フェーズ2実施後のチェック結果

**実施日:** 2026-12-19

### 最終的なパッケージ構成（更新対象）

| パッケージ | 更新前 | 更新後 | 備考 |
|---|---|---|---|
| `music-metadata` | 12.7.0 | 13.6.1 | メジャー更新（コード参照なし） |
| `@types/node` | 26.6.6 | 26.6.12 | patch |
| `tsx` | 4.23.15 | 4.23.16 | patch |
| `@typescript-eslint/eslint-plugin` | 8.73.0 | 8.76.0 | minor |
| `@typescript-eslint/parser` | 8.73.0 | 8.76.0 | minor |
| `eslint` | 10.15.0 | 10.17.0 | minor |
| `@typescript/native` (`npm:typescript`) | 7.0.2 | 7.1.2 | minor（`tsc` / typecheck / build） |
| `typescript` (`npm:@typescript/typescript6`) | 6.0.2 | 6.0.2 | 維持（`typescript-eslint` 向け互換レイヤー） |

### チェック結果

- ✅ `pnpm typecheck` (`tsc --noEmit -p tsconfig.test.json`): **通過**
- ✅ `pnpm lint` (`eslint src extension`): **通過**
- ✅ `pnpm build` (`tsc && cp -r src/config dist/config`): **通過**
- ✅ テスト（`node --import tsx --test --test-concurrency=1 "src/**/*.test.ts"`）: **44/44 通過**
- ✅ `pnpm outdated`: **未更新パッケージなし**
- ✅ `pnpm peers check`: **警告なし**
- ✅ `pnpm audit` / `pnpm audit --prod`: **既知の脆弱性 0 件**

### セキュリティ対応（`overrides` 追加）

`pnpm audit` で `eslint` 経由の devDependencies に 4 件の脆弱性（`cross-spawn` の Windows 向け 3 件: `GHSA-ghv9-86vm-4v8m` / `GHSA-m6qr-m48x-3xhh` / `GHSA-w3gc-668g-rf8f`、`minimatch` の 1 件: `GHSA-3924-r96c-gp9w`）が検出されたため、`pnpm-workspace.yaml` に以下の `overrides` を追加して解消した。

```yaml
overrides:
  cross-spawn: '>=7.1.1'
  minimatch: '>=11.0.10'
```

### `origin/main` とのコンフリクト解消

- PR #2（`chore/update-dependencies`）が `main` にマージ済みだったため、`origin/main` をマージし、`packageManager: "pnpm@12.26.0"` を維持しつつ本ブランチの最新依存バージョン・`overrides` を反映して `pnpm-lock.yaml` を再生成した。
- 不要になった `@typescript-eslint/*@8.75.0` の `minimumReleaseAgeExclude` は削除した。

### 注記

- `pnpm test` の並列実行および複数ファイル一括実行では、Node.js v22.23.4 の `node:test` IPC 処理で `src/extension/api.test.ts` が `Error: Unable to deserialize cloned data due to invalid or unsupported version.` で失敗することがある（単体実行では 14/14 通過、その他 30 件も通過）。今回のアップデートとは無関係な既存の実行挙動のため、`package.json` の `test` スクリプトは変更していない。
- `music-metadata` はコードベース内で未使用のため、別途削除を検討可能。
- TypeScript のデュアルコンパイラ構成は、`@typescript-eslint` が `typescript < 6.1.0` の peer 依存を外すまで継続する。
