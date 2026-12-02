// Official example: real-time coordinate HUD overlay (zero elevated permissions)
const { hud, player, world, events } = neo;

let layer = null;
let textEl = null;

export function startup() {
  layer = hud.createLayer('coord_hud');
  textEl = layer.addText('XYZ: ...', 8, 8, 0xffffff, true);
  events.on('tick', () => {
    const self = player.self;
    if (!self?.valid || !textEl) return;
    const p = self.pos;
    textEl.setText(`XYZ: ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)} [${world.dimension}]`);
  });
}

export function dispose() {
  layer?.unregister();
  layer = null;
  textEl = null;
}
