# 贡献指南 / Contributing

先看 [README](README.md) 与[详细指南](docs/guide.zh-CN.md)。改动前开一个 issue 说明动机，避免做完才发现方向不对。

## 仓库结构

| 路径 | 说明 |
| --- | --- |
| `index.js` | 宿主半边：cordis 插件、调度、安装、HTTP 路由 |
| `client.js` | 浏览器半边：`window.__ModuleLoader__` 模块，注册插件页那一行与「版本管理」标签 |
| `cordis.patch.yml` | bundle 挂载声明 |
| `assets/` | 图标与界面截图 |
| `docs/assets/` | README 的横幅与特性卡（SVG，跟随深浅色） |
| `tools/check-repository.mjs` | 仓库自检，CI 与本地跑同一份 |

## 本地检查

不需要装依赖：

```sh
node --check index.js && node --check client.js
node tools/check-repository.mjs
```

`check-repository.mjs` 检查的是这类**会静默坏掉**的东西：中英文案键是否对称、`dsh-au-` 类名在样式表里是否都有定义、
README 引用的图片是否存在、`package.json` 的版本号与 CHANGELOG 是否对得上。

## 改动约定

- **两个文件都是纯 ESM**，不引第三方依赖；宿主跑什么 Node，就得在这上面跑得起来
- 新增界面文案必须同时写 `COPY.zh` 和 `COPY.en`，键名一致；只加一种语言会让另一种语言显示成键名
- 样式只注入一次（id `dsh-aupdate-styles`），选择器全带 `dsh-au-` 前缀，颜色取 `--dsw-alias-*` 并带字面兜底
- 日志存 `{ code, args }`，由模板表渲染，不存成品句子——否则切语言时历史行不会跟着变
- 改设置项时，后端 `writeOverrides` 要有对应分支；**没有分支的键会被静默丢掉**，客户端会拿回包比对并提示
- 不碰 `~/.npmrc`：安装源只通过子进程的 `npm_config_registry` 传递
- 涉及安装路径的改动要保证「装失败不把包弄丢」三道闸不被绕过（装前摸目录、装前装后读版本、自动救回）

## 提交与发布

提交信息用 `type: 一句话`（`feat` / `fix` / `docs` / `chore`）。

发布由维护者执行：改版本号 → 写 CHANGELOG → `npm publish` → 装进 desktop profile 验证 → 打 tag → 建 GitHub Release。
PR 里不需要改版本号，除非那就是这个 PR 的目的。

## English

Read the README and the detailed guide first. Open an issue before a non-trivial change.

```sh
node --check index.js && node --check client.js
node tools/check-repository.mjs
```

Both source files are plain ESM with no third-party dependencies. UI strings must exist in both `COPY.zh` and `COPY.en` with identical keys; every `dsh-au-` class must be defined in the injected stylesheet; colours come from `--dsw-alias-*` with literal fallbacks. Log entries are stored as `{ code, args }` and rendered from template tables, never as finished sentences. A new setting needs a branch in `writeOverrides` — keys without one are silently dropped. `~/.npmrc` is never touched; the registry is passed to the child process through `npm_config_registry`.
