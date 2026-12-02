# 坐标 HUD (Coord HUD)

在游戏画面左上角实时渲染当前玩家坐标与维度信息。

## 特性

- **零高危权限**：仅调用 `neo.hud`、`neo.player`、`neo.world` 与 `neo.events`
- **自动清理**：实现 `dispose()` 卸载时自动注销 HUD 图层
- **生命周期**：`world`（进入世界时自动启动，退出世界时自动停止）
