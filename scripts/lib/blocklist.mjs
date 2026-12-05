// blocklist.json 的统一排版：顶层字段各占一行，每条记录独占一行。
// governance/server.py 追加时也是「一条一行」；scripts 里重写整个文件时也要走这里，
// 不要用 JSON.stringify(data, null, 2) 整体重排——几十条记录会膨胀成几百行，
// 每次改动都变成整文件 diff。
export function formatBlocklist(data) {
  const isArray = Array.isArray(data);
  const items = isArray ? data : (data.items || []);
  const line = obj => '{' + Object.entries(obj)
    .map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ') + '}';

  if (isArray) {
    const body = items.map((it, i) => '  ' + line(it) + (i < items.length - 1 ? ',' : ''));
    return '[\n' + (body.length ? body.join('\n') + '\n' : '') + ']\n';
  }

  const out = ['{'];
  for (const [k, v] of Object.entries(data)) {
    if (k === 'items') continue;
    out.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  }
  out.push('  "items": [');
  items.forEach((it, i) => out.push('    ' + line(it) + (i < items.length - 1 ? ',' : '')));
  out.push('  ]', '}');
  return out.join('\n') + '\n';
}
