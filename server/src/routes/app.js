// API untuk aplikasi Android blaster (dan login admin).
import { Router } from 'express';
import { pool } from '../db.js';
import { HttpError, wrap } from '../errors.js';
import {
  blockedMessage, checkPassword, hashPassword, requireAuth, signToken, validateCredentials,
} from '../auth.js';
import { getSettings, publicSettings } from '../settings.js';
import { getAccount, listProviders, saveAccount } from '../payout.js';
import { latestRelease, publicRelease } from '../releases.js';
import {
  claimTask, getBalance, getTodayStats, reportTask, requestWithdrawal,
} from '../tasks.js';

export const appRouter = Router();

appRouter.post('/auth/login', wrap(async (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  const { rows } = await pool.query(
    'select id, username, role, active, blacklist_reason, password_hash from users where lower(username) = lower($1)',
    [username],
  );
  const user = rows[0];
  if (!user || !(await checkPassword(password, user.password_hash))) {
    throw new HttpError(401, 'Username atau kata sandi salah');
  }
  if (!user.active) throw new HttpError(403, blockedMessage(user));
  res.json({ token: signToken(user), user: { id: user.id, username: user.username, role: user.role } });
}));

appRouter.post('/auth/register', wrap(async (req, res) => {
  const s = await getSettings();
  if (!s.allow_register) throw new HttpError(403, 'Pendaftaran ditutup. Hubungi admin.');
  const { username, password } = validateCredentials(req.body?.username, req.body?.password);
  const hash = await hashPassword(password);
  try {
    const { rows } = await pool.query(
      `insert into users (username, password_hash) values ($1, $2) returning id, username, role`,
      [username, hash],
    );
    res.status(201).json({ token: signToken(rows[0]), user: rows[0] });
  } catch (err) {
    if (err.code === '23505') throw new HttpError(409, 'Username sudah dipakai');
    throw err;
  }
}));

appRouter.use(requireAuth);

appRouter.get('/me', wrap(async (req, res) => {
  const [s, balance, today, payoutAccount, release] = await Promise.all([
    getSettings(), getBalance(req.user.id), getTodayStats(req.user.id), getAccount(req.user.id), latestRelease(),
  ]);
  res.json({
    user: req.user, ...balance, today, payout_account: payoutAccount, settings: publicSettings(s),
    app_release: publicRelease(release),
  });
}));

appRouter.post('/tasks/claim', wrap(async (req, res) => {
  res.json(await claimTask(req.user.id));
}));

appRouter.post('/tasks/:id/report', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) throw new HttpError(400, 'ID tidak valid');
  res.json(await reportTask(req.user.id, id, req.body?.status, req.body?.reason));
}));

appRouter.get('/history', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `select t.id, t.phone, t.status, t.sent_at, t.fail_reason, c.name as campaign_name,
            r.amount as reward
     from targets t join campaigns c on c.id = t.campaign_id
     left join reward_ledger r on r.target_id = t.id
     where t.claimed_by = $1 and t.status <> 'claimed'
     order by coalesce(t.sent_at, t.claimed_at) desc nulls last limit 50`,
    [req.user.id],
  );
  res.json({ items: rows });
}));

appRouter.get('/withdrawals', wrap(async (req, res) => {
  const { rows } = await pool.query(
    `select id, amount, method, account, status, note, created_at, processed_at
     from withdrawals where user_id = $1 order by created_at desc limit 50`,
    [req.user.id],
  );
  res.json({ items: rows });
}));

appRouter.get('/payout/providers', wrap(async (_req, res) => {
  res.json({ items: await listProviders() });
}));

appRouter.put('/payout/account', wrap(async (req, res) => {
  res.json({ account: await saveAccount(req.user.id, req.body ?? {}) });
}));

appRouter.post('/withdrawals', wrap(async (req, res) => {
  res.status(201).json(await requestWithdrawal(req.user.id, req.body ?? {}));
}));
