import { pool } from './db.js';
import { getSettings } from './settings.js';

const TTL_MS = 10_000;
let hit = { at: 0, p: null };

/** true bila masih ada nomor yang bisa diambil blaster: kampanye berjalan dengan target pending, dan blast HP/PC tidak dimatikan. */
export function stockAvailable() {
  if (hit.p && Date.now() - hit.at < TTL_MS) return hit.p;
  const p = (async () => {
    const s = await getSettings();
    if (!s.hp_enabled && !s.pc_enabled) return false;
    const { rows } = await pool.query(
      `select exists (select 1 from targets t join campaigns c on c.id = t.campaign_id
         where c.status = 'running' and t.status = 'pending') as ada`,
    );
    return rows[0].ada === true;
  })();
  hit = { at: Date.now(), p };
  p.catch(() => { if (hit.p === p) hit = { at: 0, p: null }; });
  return p;
}

/** Untuk tes: buang cache. */
export function resetStockCache() { hit = { at: 0, p: null }; }
