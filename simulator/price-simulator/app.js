import { money, vietnamTime, profileInput } from './model.mjs';

const $ = (id) => document.getElementById(id);
const form = $('simulation');
let catalog;
let pending;
let explanation;
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
const link = (name, url) => {
  const element = node('a', name);
  if (/^https:\/\//.test(url)) {
    element.href = url;
    element.target = '_blank';
    element.rel = 'noopener noreferrer';
  }
  return element;
};
const table = (headings, rows) => {
  const container = node('div', undefined, 'table-scroll');
  const element = node('table');
  const header = node('tr');
  for (const title of headings) {
    const th = node('th', title);
    th.scope = 'col';
    header.append(th);
  }
  const thead = node('thead');
  thead.append(header);
  element.append(thead);
  const body = node('tbody');
  for (const row of rows) {
    const tr = node('tr');
    for (const value of row) tr.append(node('td', value));
    body.append(tr);
  }
  element.append(body);
  container.append(element);
  return container;
};
const selected = () =>
  [...form.querySelectorAll('input[name="tariff"]:checked')].map((input) => input.value);
const input = () =>
  profileInput({
    start: $('start').value,
    end: $('end').value,
    amount: $('amount').value,
    mode: form.elements.mode.value,
    tariffs: selected(),
  });

function invalidate() {
  pending?.abort();
  pending = undefined;
  $('results').replaceChildren();
  clearExplanation('Thông số đã thay đổi. Tính lại phiên để cập nhật minh họa.');
  $('error').hidden = true;
  document.querySelector('.results').setAttribute('aria-busy', 'false');
  $('calculate').disabled = !catalog;
  $('calculate').textContent = 'So sánh chi phí';
  $('result-status').textContent = 'Thông số đã thay đổi. Bấm So sánh chi phí để tính lại.';
  const power = form.elements.mode.value === 'power';
  $('amount-label').textContent = power ? 'Công suất đều (kW)' : 'Điện năng (kWh)';
  $('amount').removeAttribute('max');
  if (!power) $('amount').max = '10000';
  try {
    $('energy-help').textContent =
      `Điện năng giả lập: ${(input().source.profile.energy_wh / 1000).toLocaleString('vi-VN')} kWh, cấp đều trong phiên.`;
  } catch {
    $('energy-help').textContent =
      'Giả định điện năng được cấp đều. Phiên tối đa 7 ngày và 10.000 kWh.';
  }
  const full = selected().length >= 8;
  for (const checkbox of form.querySelectorAll('input[name="tariff"]'))
    checkbox.disabled = full && !checkbox.checked;
}

function clearExplanation(message) {
  explanation = undefined;
  $('demo-content').hidden = true;
  $('demo-tariff').replaceChildren();
  $('demo-segment').replaceChildren();
  $('demo-explanation').replaceChildren();
  $('demo-timeline').replaceChildren();
  $('demo-range').replaceChildren();
  $('demo-total').replaceChildren();
  $('demo-status').textContent = message;
}

const quantity = (value) => value.toLocaleString('vi-VN', { maximumFractionDigits: 3 });
const hours = (from, to) => (new Date(to) - new Date(from)) / 3600000;

function explainSegment() {
  const result = explanation.results[Number($('demo-tariff').value)];
  const index = Number($('demo-segment').value);
  const segment = result.segments[index];
  const duration = hours(explanation.source.start, explanation.source.end);
  const span = hours(segment.from, segment.to);
  const energy = explanation.source.energy_wh / 1000;
  const parts = $('demo-explanation');
  parts.replaceChildren();
  for (const [name, expression, detail] of [
    [
      'Phân bổ điện năng',
      `${quantity(energy)} kWh × (${quantity(span)} giờ / ${quantity(duration)} giờ) ≈ ${quantity(segment.energy_wh / 1000)} kWh`,
      'Điện năng cấp đều: khung dài hơn nhận nhiều điện năng hơn. Kết quả nội suy được lưu tới Wh.',
    ],
    [
      'Nhân với đơn giá',
      `${quantity(segment.energy_wh / 1000)} kWh × ${money(segment.price_per_kwh_vnd)}/kWh ≈ ${money(segment.amount_vnd)}`,
      'Đây là tiền của riêng khung đang xem, làm tròn tới đồng để hiển thị.',
    ],
  ]) {
    const part = node('div', undefined, 'demo-step');
    part.append(
      node('h4', name),
      node('p', expression, 'demo-equation'),
      node('p', detail, 'muted'),
    );
    parts.append(part);
  }
  const timeline = $('demo-timeline');
  timeline.replaceChildren();
  $('demo-range').replaceChildren(
    node('span', vietnamTime(explanation.source.start)),
    node('span', vietnamTime(explanation.source.end)),
  );
  let position = 0;
  const max = Math.max(1, ...result.segments.map((s) => s.price_per_kwh_vnd));
  for (const [i, part] of result.segments.entries()) {
    const width = (hours(part.from, part.to) / duration) * 1000;
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const [key, value] of Object.entries({
      x: position,
      y: 4,
      width,
      height: 56,
      fill: 'currentColor',
      'fill-opacity': 0.35 + (0.65 * part.price_per_kwh_vnd) / max,
      stroke: i === index ? 'white' : 'none',
      'stroke-width': 3,
      'vector-effect': 'non-scaling-stroke',
    }))
      rect.setAttribute(key, value);
    const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
    title.textContent = `${part.label}: ${vietnamTime(part.from)} đến ${vietnamTime(part.to)}, ${quantity(part.energy_wh / 1000)} kWh`;
    rect.append(title);
    timeline.append(rect);
    position += width;
  }
  timeline.setAttribute(
    'aria-label',
    `${result.segments.length} khung trong ${quantity(duration)} giờ. Đang xem ${segment.label}, từ ${vietnamTime(segment.from)} đến ${vietnamTime(segment.to)}: ${quantity((span / duration) * 100)}% thời gian, ${quantity(segment.energy_wh / 1000)} kWh.`,
  );
}

function explainTariff() {
  const result = explanation.results[Number($('demo-tariff').value)];
  $('demo-segment').replaceChildren(
    ...result.segments.map((segment, index) => {
      const option = node(
        'option',
        `${index + 1}. ${segment.label} · ${vietnamTime(segment.from)} → ${vietnamTime(segment.to)}`,
      );
      option.value = index;
      return option;
    }),
  );
  const total = $('demo-total');
  total.replaceChildren();
  const lines = result.segments.reduce((sum, segment) => sum + segment.amount_vnd, 0);
  total.append(
    node(
      'p',
      `Cộng các khung: ${money(lines)}. Điều chỉnh làm tròn: ${money(result.rounding_vnd)}. Tiền điện cuối cùng: ${money(result.energy_total_vnd)}.`,
      'muted',
    ),
  );
  const equation = node('div', undefined, 'settlement');
  for (const [label, value] of [
    ['Tiền điện', result.energy_total_vnd],
    ['Phí thời gian', result.time_fee_vnd],
    ['Tổng giả lập', result.total_vnd],
  ]) {
    if (equation.children.length)
      equation.append(node('span', label === 'Tổng giả lập' ? '=' : '+', 'settlement-sign'));
    const item = node('div');
    item.append(node('span', label), node('strong', money(value)));
    equation.append(item);
  }
  total.append(equation);
  const perMinute =
    catalog.templates.find((template) => template.id === result.tariff.id)?.per_minute_vnd ?? 0;
  total.append(
    node(
      'p',
      `Phí thời gian: ${quantity(hours(explanation.source.start, explanation.source.end) * 60)} phút × ${money(perMinute)}/phút ≈ ${money(result.time_fee_vnd)}. Tiền điện được làm tròn một lần trên tổng chính xác; điều chỉnh ở trên giải thích chênh lệch với các dòng đã làm tròn.`,
      'muted',
    ),
  );
  explainSegment();
}

function renderCatalog(data) {
  $('tariffs').replaceChildren();
  $('source-tariffs').replaceChildren();
  for (const [i, tariff] of data.templates.entries()) {
    const label = node('label', undefined, 'tariff-option');
    const checkbox = node('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'tariff';
    checkbox.value = tariff.id;
    checkbox.checked = i < 2;
    label.append(checkbox, node('span', tariff.name));
    $('tariffs').append(label);
    const detail = node('details');
    detail.append(node('summary', tariff.name));
    detail.append(node('p', tariff.note, 'source-note'));
    detail.append(
      node(
        'p',
        `Múi giờ gốc: ${tariff.timezone}. Trong phép so sánh, khung giờ được áp theo giờ Việt Nam.${tariff.per_minute_vnd ? ` Phí thời gian: ${money(tariff.per_minute_vnd)}/phút.` : ''}`,
        'muted',
      ),
    );
    detail.append(
      table(
        ['Khung giờ', 'Ngày áp dụng', 'Giá quy đổi / kWh', 'Giá gốc'],
        tariff.bands.map((band) => [
          `${band.label} · ${band.start}–${band.end}`,
          { all: 'Mọi ngày', weekday: 'Thứ Hai–thứ Sáu', weekend: 'Thứ Bảy–Chủ nhật' }[band.days] ??
            band.days,
          money(band.price_per_kwh_vnd),
          band.original ?? 'VND',
        ]),
      ),
    );
    detail.append(link('Mở nguồn biểu giá ↗', tariff.source));
    $('source-tariffs').append(detail);
  }
  const method = data.methodology;
  $('formulas').replaceChildren(
    ...method.formulas.map((formula) => {
      const block = node('div', undefined, 'formula');
      block.append(
        node('h3', formula.name),
        node('p', formula.expression, 'expression'),
        node('p', formula.detail, 'muted'),
      );
      return block;
    }),
  );
  $('assumptions').replaceChildren(...method.assumptions.map((text) => node('li', text)));
  $('cost-model').textContent = method.cost_model;
  $('version').textContent =
    `Phương pháp ${method.version} · Cùng bộ tính và quy tắc làm tròn với CSMS.`;
  $('fx').textContent =
    `Ảnh chụp tỷ giá ${data.fx.as_of}: 1 CNY = ${money(data.fx.CNY)}, 1 USD = ${money(data.fx.USD)}, 1 EUR = ${money(data.fx.EUR)}. ${data.fx.note}.`;
  $('references').replaceChildren(
    ...method.references.map((reference) => {
      const li = node('li');
      li.append(link(reference.name, reference.url));
      return li;
    }),
  );
}

function renderResults(data) {
  explanation = data;
  $('demo-tariff').replaceChildren(
    ...data.results.map((result, index) => {
      const option = node('option', result.tariff.name);
      option.value = index;
      return option;
    }),
  );
  $('demo-status').textContent =
    `${quantity(data.source.energy_wh / 1000)} kWh · ${vietnamTime(data.source.start)} → ${vietnamTime(data.source.end)}. Minh họa dùng kết quả của phiên vừa tính.`;
  $('demo-content').hidden = false;
  explainTariff();
  const results = $('results');
  results.replaceChildren();
  results.append(
    table(
      ['Biểu giá', 'Tiền điện', 'Phí thời gian', 'Tổng (VND)'],
      data.results.map((result) => [
        result.tariff.name,
        money(result.energy_total_vnd),
        money(result.time_fee_vnd),
        money(result.total_vnd),
      ]),
    ),
  );
  const max = Math.max(1, ...data.results.map((result) => result.total_vnd));
  for (const result of data.results) {
    const comparison = node('div', undefined, 'comparison');
    const label = node('label', `${result.tariff.name} · ${money(result.total_vnd)}`);
    const meter = node('meter');
    meter.min = 0;
    meter.max = max;
    meter.value = result.total_vnd;
    meter.setAttribute('aria-label', `${result.tariff.name}: ${money(result.total_vnd)}`);
    label.append(meter);
    comparison.append(label);
    results.append(comparison);
    const detail = node('details');
    detail.open = data.results.length === 1;
    detail.append(node('summary', `Phân rã · ${result.tariff.name}`));
    detail.append(
      table(
        ['Khung giờ · giờ Việt Nam', 'Điện năng (kWh)', 'Đơn giá / kWh', 'Thành tiền'],
        result.segments.map((segment) => [
          `${segment.label}\n${vietnamTime(segment.from)} → ${vietnamTime(segment.to)}`,
          (segment.energy_wh / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 3 }),
          money(segment.price_per_kwh_vnd),
          money(segment.amount_vnd),
        ]),
      ),
    );
    detail.append(
      node(
        'p',
        `Điều chỉnh làm tròn tổng tiền điện: ${money(result.rounding_vnd)}. Tiền điện: ${money(result.energy_total_vnd)}. Phí thời gian: ${money(result.time_fee_vnd)}. Tổng: ${money(result.total_vnd)}.`,
        'muted',
      ),
    );
    results.append(detail);
  }
  $('result-status').textContent =
    `${(data.source.energy_wh / 1000).toLocaleString('vi-VN')} kWh · ${vietnamTime(data.source.start)} → ${vietnamTime(data.source.end)} · ${data.methodology_version}. Kết quả theo dữ liệu nghiên cứu và giả định cấp điện đều.`;
}

async function loadCatalog() {
  $('retry').hidden = true;
  $('catalog-status').textContent = 'Đang tải biểu giá nghiên cứu…';
  try {
    const response = await fetch('/api/public/v1/pricing/templates', {
      credentials: 'omit',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new Error(
        response.status === 429
          ? 'Bạn đã gửi nhiều yêu cầu. Thử lại sau một phút.'
          : 'Chưa tải được biểu giá.',
      );
    const data = await response.json();
    renderCatalog(data);
    catalog = data;
    $('catalog-status').textContent =
      `${data.templates.length} biểu giá nghiên cứu · Không cần tài khoản · Giờ Việt Nam (UTC+7)`;
    $('calculate').disabled = false;
    $('demo-example').disabled = false;
  } catch (error) {
    $('catalog-status').textContent = `${error.message} Kiểm tra kết nối và tải lại.`;
    $('retry').hidden = false;
  }
}

form.addEventListener('input', invalidate);
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  pending?.abort();
  $('error').hidden = true;
  $('results').replaceChildren();
  clearExplanation('Đang tính phiên sạc để minh họa…');
  let body;
  try {
    body = input();
  } catch (error) {
    $('error').textContent = error.message;
    $('error').hidden = false;
    $('demo-status').textContent = 'Thông số chưa hợp lệ. Kiểm tra phiên sạc ở trên rồi tính lại.';
    return;
  }
  const controller = new AbortController();
  pending = controller;
  $('calculate').disabled = true;
  $('calculate').textContent = 'Đang tính…';
  document.querySelector('.results').setAttribute('aria-busy', 'true');
  $('result-status').textContent = 'Đang tính bằng bộ tính giá CSMS…';
  try {
    const response = await fetch('/api/public/v1/pricing/simulate', {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    });
    if (!response.ok)
      throw new Error(
        response.status === 429
          ? `Đã đạt giới hạn yêu cầu. Thử lại sau ${response.headers.get('Retry-After') ?? 60} giây.`
          : response.status === 400
            ? 'Thông số phiên chưa hợp lệ. Kiểm tra thời gian, điện năng và biểu giá.'
            : 'Dịch vụ tính giá đang gián đoạn. Vui lòng thử lại.',
      );
    const data = await response.json();
    if (pending === controller) renderResults(data);
  } catch (error) {
    if (controller.signal.aborted) return;
    $('error').textContent =
      error.name === 'TimeoutError' ? 'Tính giá quá thời gian. Vui lòng thử lại.' : error.message;
    $('error').hidden = false;
    $('result-status').textContent = 'Chưa có kết quả cho thông số này.';
    $('demo-status').textContent = 'Chưa có kết quả để minh họa. Thử tính lại phiên sạc ở trên.';
  } finally {
    if (pending === controller) {
      pending = undefined;
      $('calculate').disabled = false;
      $('calculate').textContent = 'So sánh chi phí';
      document.querySelector('.results').setAttribute('aria-busy', 'false');
    }
  }
});
$('retry').addEventListener('click', loadCatalog);
$('demo-tariff').addEventListener('change', explainTariff);
$('demo-segment').addEventListener('change', explainSegment);
$('demo-example').addEventListener('click', () => {
  $('start').value = `${today}T21:00`;
  const next = new Date(today + 'T00:00:00Z');
  next.setUTCDate(next.getUTCDate() + 1);
  $('end').value = `${next.toISOString().slice(0, 10)}T07:00`;
  form.elements.mode.value = 'energy';
  $('amount').value = '10';
  for (const checkbox of form.querySelectorAll('input[name="tariff"]'))
    checkbox.checked = checkbox.value === 'cn-2-khung';
  invalidate();
  form.requestSubmit();
});
const today = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());
$('start').value = `${today}T16:30`;
$('end').value = `${today}T18:30`;
loadCatalog();
