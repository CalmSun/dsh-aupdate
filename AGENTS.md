# AGENTS.md

给在本仓库里工作的编码代理的约定。人读的版本是 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 事实来源

- 版本号只有一个来源：`package.json` 的 `version`。README 与 CHANGELOG 里出现的版本号必须与它一致
- 功能说明以 `index.js` / `client.js` 的实际行为为准；README 写错了就改 README，不要为了对上文档改代码
- 兼容性以 `engines.dsh` 为准

## 改完必须跑

```sh
node --check index.js && node --check client.js
node tools/check-repository.mjs
```

两个文件都是纯 ESM、无第三方依赖。不要引入依赖：宿主的 Node 版本不受这里控制。

## 容易踩的坑

- **文案键必须对称**：只往 `COPY.zh` 加键，英文界面会显示成键名。自检会拦
- **设置键必须后端有分支**：`writeOverrides` 没有分支的键会被静默丢掉，界面显示「已保存」但值是旧的
- **日志不存句子**：存 `{ code, args }`，否则切语言时历史行不会跟着变
- **样式只注入一次**，选择器全带 `dsh-au-` 前缀；颜色取 `--dsw-alias-*` 并带字面兜底，否则暗色下看不清
- **不要碰 `~/.npmrc`**：安装源通过子进程的 `npm_config_registry` 传
- **安装路径的三道闸不能绕**：装前摸目录（`canTouch`）、装前装后读版本、判定 `vanished` 后自动救回。绕过任何一道，pnpm 在 Windows 上 `EPERM` 时会把包卸掉且不装回来，宿主直接 bundle 解析失败
- **接口要过准入**：四个 HTTP 路由都要走宿主的 `connection.admit`（旧宿主 `requestRejection`）。不用「只认回环地址」当判据，浏览器里任何网页都能向 127.0.0.1 发请求

## 提交

`type: 一句话`，type 取 `feat` / `fix` / `docs` / `chore`。不要提交 `*.tgz`、`node_modules/`、本机绝对路径或任何凭据。

## 发布（仅维护者）

改版本号 → 写 CHANGELOG 条目 → `npm publish` → 轮询 `https://registry.npmjs.org/dsh-aupdate/-/dsh-aupdate-<v>.tgz` 直到 200
→ 装进目标 profile 验证 → 打 annotated tag → 建 GitHub Release。npm 的元数据比 tarball 先可见，不轮询就装会 404。
