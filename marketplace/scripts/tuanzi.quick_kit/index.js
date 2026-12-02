// Official example: Alt+X actionbar status summary
const { chat, player } = neo;

export function startup() {
  const self = player.self;
  if (!self?.valid) return;
  const pos = self.pos;
  const hp = self.health.toFixed(1);
  chat.actionbar(`HP ${hp} | XYZ ${Math.floor(pos.x)}, ${Math.floor(pos.y)}, ${Math.floor(pos.z)}`);
}
