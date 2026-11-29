# 安全策略 / Security policy

发现安全问题请走 [GitHub 私密漏洞上报](https://github.com/CalmSun/dsh-aupdate/security/advisories/new)，不要开公开 issue。

- 报告里请写清：受影响的版本、最小可复现步骤（脱敏后）、影响范围
- 不要贴 token、账号标识、私有路径或会话内容；如果凭据已经泄露，请先在签发方撤销
- 兼容性以实际包与对应 Release 说明为准，不承诺未来所有宿主版本都可用

本项目不运营任何上游服务或账号系统；它只按 npm 上的版本号调用 profile 自己的 `dsh plugin add`。

Report vulnerabilities privately through [GitHub private vulnerability reporting](https://github.com/CalmSun/dsh-aupdate/security/advisories/new). Do not post credentials, exploit details or private account data in a public issue.

Reports should identify affected versions, a minimal redacted reproduction and impact. Supported compatibility is declared by the actual package and release notes; there is no blanket guarantee for future host releases. If an active credential was exposed, revoke it through its issuer.
