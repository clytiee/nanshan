# server/ — 网站版专属文件与后端配置

这些文件**不属于 Chrome 扩展**，`extension/` 里没有，也不该塞进 `manifest.json` 的包。
它们只服务于 `http://47.101.149.228:8080/` 这个静态站 + 定位 API。
放在这里是为了换机器、重装、或线上被误删时能一键找回（2026-12-04 曾因覆盖部署丢失
`shim.js` 导致网站版整个白屏）。

## 文件对应关系

| 仓库内 | 线上位置 | 说明 |
|---|---|---|
| `shim.js` | `/var/www/nanshan/shim.js` | `chrome.*` API 的桩：runtime.getURL / storage.local·sync / storage.onChanged / sendMessage。站点没有扩展宿主，全靠它 |
| `index.html` | `/var/www/nanshan/index.html` | 只有一条 meta refresh 跳 `poem.html` |
| `server.py` | `/opt/nanshan/server.py` | 定位 API（127.0.0.1:8090）：`/locate` 记映射、`/poem` 直取单首、`/hit` 热度统计 |
| `nanshan-api.service` | `/etc/systemd/system/nanshan-api.service` | 上面那个 API 的 unit，User=www-data |
| `nanshan.conf` | `/etc/nginx/sites-available/nanshan.conf` | listen 8080，root 指向站点目录，`/_api/` 反代到 8090 |

## 三个页面里的额外一行

站点版 `poem.html`、`settings.html`、`history.html` 各比仓库版本多一行：

```html
<script src="shim.js"></script>
```

位置在 `<head>` 第 9 行、所有 module 脚本之前（shim 必须最先执行）。
这行由 `scripts/deploy-site.ps1` 在解包后自动补回，**不要**写进 `extension/` 的 html，
否则扩展里会多加载一个没用的脚本。

## 部署

```powershell
pwsh scripts/deploy-site.ps1            # 扩展文件 + shim.js + index.html
pwsh scripts/deploy-site.ps1 -DryRun    # 只压包
```

后端与 nginx 配置不随 `deploy-site.ps1` 覆盖（改错会把整站打挂），需要时手动：

```bash
scp server.py root@47.101.149.228:/opt/nanshan/server.py
scp nanshan-api.service root@47.101.149.228:/etc/systemd/system/
scp nanshan.conf root@47.101.149.228:/etc/nginx/sites-available/
ssh root@47.101.149.228 'systemctl daemon-reload && systemctl restart nanshan-api && nginx -t && systemctl reload nginx'
```
