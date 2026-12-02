// Official example: world join greeting
const { chat, player, world } = neo;

export function startup() {
  const name = player.self?.name ?? 'Player';
  chat.log(`Welcome back, ${name}! Dimension: ${world.dimension}, Time: ${world.time}`);
}
