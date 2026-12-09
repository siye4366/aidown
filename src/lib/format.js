export function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const diff = now.getTime() - d.getTime();
  if (diff >= 0 && diff < 60000) return '刚刚';
  if (diff >= 0 && diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
  if (sameDay) return '今天 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  if (d.getFullYear() === now.getFullYear()) {
    return (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  return d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日';
}

export function formatFullDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return sec + ' 秒';
  return Math.floor(sec / 60) + ' 分 ' + (sec % 60) + ' 秒';
}

export function formatChars(n) {
  const num = Number(n) || 0;
  if (num >= 10000) return (num / 10000).toFixed(1) + ' 万字';
  return num.toLocaleString('zh-CN') + ' 字';
}

export function shortPath(p, max = 54) {
  const s = String(p || '');
  if (s.length <= max) return s;
  return s.slice(0, 18) + ' … ' + s.slice(-(max - 21));
}

export function scoreTone(score, threshold) {
  const n = Number(score) || 0;
  if (threshold !== undefined && n <= threshold) return 'good';
  if (n >= 75) return 'bad';
  return 'warn';
}

export function statusLabel(status) {
  const map = {
    completed: '已达标', 'max-rounds': '已达最大轮次', running: '进行中', error: '出错',
    cancelled: '已停止', starting: '准备中', plateau: '已到平台期'
  };
  return map[status] || '未知';
}

export function extOf(name = '') {
  return String(name).split('.').pop().toLowerCase();
}

export function finalFormatLabel(fmt) {
  return ({ docx: 'Word', pdf: 'PDF', md: 'Markdown', html: '网页', txt: '纯文本', rtf: 'RTF' })[fmt] || String(fmt || '').toUpperCase();
}
