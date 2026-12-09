export function mapModelItem(model) {
  const name = typeof model?.id === 'string' ? model.id.trim() : '';
  if (!name) return null;
  const item = { name };
  const label = typeof model?.name === 'string' ? model.name.trim() : '';
  if (label && label !== name) item.label = label;
  if (Array.isArray(model?.efforts)) {
    const seen = new Set();
    const efforts = [];
    for (const effort of model.efforts) {
      if (typeof effort !== 'string') continue;
      const value = effort.trim();
      if (!value || value.includes(',') || seen.has(value)) continue;
      seen.add(value);
      efforts.push(value);
    }
    if (efforts.length) item.efforts = efforts;
  }
  return item;
}

function gatewayRoot(gateway) {
  const hasRoot = typeof gateway?.root === 'string' && gateway.root.trim() !== '';
  const raw = hasRoot ? gateway.root.trim() : (typeof gateway?.v1 === 'string' ? gateway.v1.trim() : '');
  if (!raw) throw new TypeError('A valid loopback Magpie gateway URL is required');
  const match = /^(https?):\/\/([^/?#]+)(\/.*)?$/i.exec(raw);
  if (!match) throw new TypeError('Gateway must be an HTTP(S) loopback URL');
  const authority = match[2];
  const path = match[3] ?? '';
  if (path !== '' && path !== '/' && (hasRoot || (path !== '/v1' && path !== '/v1/'))) {
    throw new TypeError('Gateway URL path must be a loopback root or a /v1 endpoint');
  }
  if (authority.includes('@') || authority.includes('%')) throw new TypeError('Gateway credentials and encoded hosts are not allowed');
  const hostMatch = /^(localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?$/i.exec(authority);
  if (!hostMatch || (hostMatch[2] && (+hostMatch[2] < 1 || +hostMatch[2] > 65535))) {
    throw new TypeError('Gateway must use localhost, 127.0.0.1, or [::1]');
  }
  return `${match[1].toLowerCase()}://${authority}/agent/motty/v1`;
}

export function buildSelectionPayload({ gateway, model, models }) {
  const url = gatewayRoot(gateway);
  const active = typeof model?.id === 'string' ? model.id.trim() : '';
  if (!active) throw new TypeError('A selected model is required');
  const result = [];
  const seen = new Set();
  for (const candidate of Array.isArray(models) ? models : []) {
    const item = mapModelItem(candidate);
    if (item && !seen.has(item.name)) { seen.add(item.name); result.push(item); }
  }
  if (!seen.has(active)) {
    const selected = mapModelItem(model) ?? { name: active };
    result.unshift(selected);
    seen.add(active);
  }
  return { 'gateway.url': url, model: active, models: result };
}

export const agent = {
  id: 'motty', name: 'Motty', dir: '~/.config/magpie/motty-home',
  config: '~/.config/magpie/motty-agent.json', format: 'json', model: 'model',
  icon: 'https://raw.githubusercontent.com/t8y2/motty/main/assets/icon.png',
  notice: 'Quit Motty before selecting a model, then reopen it after success. New unpinned conversations follow the default model. 选择模型前请完全退出 Motty，成功后重新打开；未固定的新对话将跟随默认模型。',
};

export function connect(input) { return buildSelectionPayload(input); }
