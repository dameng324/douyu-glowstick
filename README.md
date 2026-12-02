# 斗鱼荧光棒 · Douyu Glowstick

在无桌面的 Linux 主机或 NAS 上运行，通过浏览器扫码、管理房间和查看结果。单账号运行，支持手动任务、每日定时任务、只领取、固定数量和按背包百分比分配。仅赠送背包内的普通荧光棒（道具 268）。

## Docker Compose

安装 Docker 和 Compose 后，在部署目录执行：

```sh
curl -fsSLO https://raw.githubusercontent.com/dameng324/douyu-glowstick/main/compose.yaml
(umask 077 && printf 'ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .env)
docker compose up -d
```

首次部署时生成一次密码。打开 `http://服务器地址:8080`，管理用户名为 `admin`，密码见部署目录的 `.env`。默认端口供可信局域网使用；跨网络访问请使用 HTTPS 反向代理或 VPN。镜像为 `ghcr.io/dameng324/douyu-glowstick:latest`，支持 linux/amd64 和 linux/arm64。

1. 点击「获取登录二维码」，用斗鱼 App 的「我的 → 扫一扫」确认。服务在同一个无头 Chromium 会话中读取账号信息后保存登录态。二维码过期后可重新获取。如平台要求额外人工验证，登录会暂停。
2. 首页「我的粉丝牌」按等级从高到低显示主播、房间号、粉丝牌等级与排名、今日亲密度和亲密度。点击「刷新背包和粉丝牌」可重新读取。在「分配规则」添加房间、选择数量或百分比。房间列表留空时仅尝试领取。固定数量不足则停止，百分比不足 100% 时保留余量。
3. 保存后手动执行，或开启按北京时间每日运行。管理页关闭后调度继续。服务离线期间错过的时间不补跑。每个账号保存独立规则。
4. 查看「执行记录」。任务会比较访问直播间前后的背包，数量未增加时会按实记录。若赠送结果不明或服务在任务中断开，下次赠送暂停，先在斗鱼中核对记录，再在概览解除暂停。

登录态、配置和最近 100 次执行记录保存在 `/data` 的 SQLite 数据库。请限制数据卷和备份的读取权限。使用单实例挂载该卷。更新镜像可执行 `docker compose pull && docker compose up -d`。退出账号会移除服务使用的登录态。

## 开发和验证

使用 Node.js 24 或更高版本，安装 Chromium，并设置 `CHROMIUM_PATH` 指向可执行文件。

```sh
npm ci
npm test
npm run build
ADMIN_PASSWORD='本地开发请设置自己的长密码' npm start
```

Actions 在两个原生 Linux 架构上构建镜像并验证 Chromium、健康检查、管理页面和 API。主分支发布 `latest` 和完整提交 SHA 标签（`sha-<commit>`），版本标签 `vX.Y.Z` 发布对应的 `X.Y.Z`。测试使用模拟账号数据，不需要斗鱼账号或登录凭证。

本项目参考 [Curtion/douyu-keep](https://github.com/Curtion/douyu-keep) 的网页端领取和背包荧光棒赠送流程，独立实现服务端和管理界面。上游网页及接口可能变更。
