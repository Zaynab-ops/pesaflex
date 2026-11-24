import { Router } from 'express';
import { query } from '../../db/pool.js';
import { audit } from '../../lib/audit.js';
import { badRequest, notFound } from '../../lib/http.js';
import { requirePermission } from '../../middleware/auth.js';
import { adminWriteLimiter } from '../../middleware/security.js';
import { validate } from '../../middleware/validate.js';
import {
  categoryInput, categoryPatch, idParam, tipInput, tipPatch, type Category, type Tip,
} from '../../../../shared/schemas.js';
import { resourceInput, resourcePatch, type SupportResource } from '../../../../shared/planning.js';

/** Default budget categories and the money tips students see. */
export const contentRouter = Router();
contentRouter.use(requirePermission('content.manage'));

const slugify = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'category';

// ---------- categories ----------
const CATEGORY_COLS = `id, name, slug, icon, sort_order AS "sortOrder", is_active AS "isActive", kind`;

contentRouter.get('/categories', async (_req, res, next) => {
  try {
    const { rows } = await query<Category>(`SELECT ${CATEGORY_COLS} FROM categories ORDER BY sort_order, name`);
    res.json({ categories: rows });
  } catch (e) { next(e); }
});

contentRouter.post('/categories', adminWriteLimiter, validate({ body: categoryInput }), async (req, res, next) => {
  try {
    const c = req.body as Omit<Category, 'id' | 'slug'>;
    const { rows: [row] } = await query<Category>(
      `INSERT INTO categories (name, slug, icon, sort_order, is_active, kind) VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${CATEGORY_COLS}`, [c.name, slugify(c.name), c.icon, c.sortOrder, c.isActive, c.kind ?? 'flexible']);
    await audit(req, 'category.create', { type: 'category', id: row!.id }, { name: c.name });
    res.status(201).json({ category: row });
  } catch (e) { next(e); }
});

contentRouter.patch('/categories/:id', adminWriteLimiter, validate({ params: idParam, body: categoryPatch }), async (req, res, next) => {
  try {
    const { id } = req.params as { id: string };
    const p = req.body as Partial<Omit<Category, 'id' | 'slug'>>;
    if (Object.keys(p).length === 0) throw badRequest('Nothing to update');
    // column names come from this fixed map, values are always parameters
    const map = { name: 'name', icon: 'icon', sortOrder: 'sort_order', isActive: 'is_active', kind: 'kind' } as const;
    const sets: string[] = []; const vals: unknown[] = [id];
    for (const [k, col] of Object.entries(map)) {
      if (k in p) { vals.push(p[k as keyof typeof p]); sets.push(`${col} = $${vals.length}`); }
    }
    const { rows: [row] } = await query<Category>(`UPDATE categories SET ${sets.join(', ')} WHERE id = $1 RETURNING ${CATEGORY_COLS}`, vals);
    if (!row) throw notFound('Category');
    await audit(req, 'category.update', { type: 'category', id }, { changes: p });
    res.json({ category: row });
  } catch (e) { next(e); }
});

// ---------- tips / financial literacy content ----------
const TIP_COLS = `id, title, body, is_published AS "isPublished", updated_at AS "updatedAt"`;

contentRouter.get('/tips', async (_req, res, next) => {
  try {
    const { rows } = await query<Tip>(`SELECT ${TIP_COLS} FROM tips ORDER BY updated_at DESC`);
    res.json({ tips: rows });
  } catch (e) { next(e); }
});

contentRouter.post('/tips', adminWriteLimiter, validate({ body: tipInput }), async (req, res, next) => {
  try {
    const t = req.body as Omit<Tip, 'id' | 'updatedAt'>;
    const { rows: [row] } = await query<Tip>(
      `INSERT INTO tips (title, body, is_published) VALUES ($1, $2, $3) RETURNING ${TIP_COLS}`, [t.title, t.body, t.isPublished]);
    await audit(req, 'tip.create', { type: 'tip', id: row!.id }, { title: t.title, published: t.isPublished });
    res.status(201).json({ tip: row });
  } catch (e) { next(e); }
});

contentRouter.patch('/tips/:id', adminWriteLimiter, validate({ params: idParam, body: tipPatch }), async (req, res, next) => {
  try {
    const { id } = req.params as { id: string };
    const p = req.body as Partial<Omit<Tip, 'id' | 'updatedAt'>>;
    if (Object.keys(p).length === 0) throw badRequest('Nothing to update');
    const map = { title: 'title', body: 'body', isPublished: 'is_published' } as const;
    const sets: string[] = ['updated_at = now()']; const vals: unknown[] = [id];
    for (const [k, col] of Object.entries(map)) {
      if (k in p) { vals.push(p[k as keyof typeof p]); sets.push(`${col} = $${vals.length}`); }
    }
    const { rows: [row] } = await query<Tip>(`UPDATE tips SET ${sets.join(', ')} WHERE id = $1 RETURNING ${TIP_COLS}`, vals);
    if (!row) throw notFound('Tip');
    await audit(req, 'tip.update', { type: 'tip', id }, { fields: Object.keys(p) });
    res.json({ tip: row });
  } catch (e) { next(e); }
});

contentRouter.delete('/tips/:id', adminWriteLimiter, validate({ params: idParam }), async (req, res, next) => {
  try {
    const { id } = req.params as { id: string };
    const { rowCount } = await query('DELETE FROM tips WHERE id = $1', [id]);
    if (!rowCount) throw notFound('Tip');
    await audit(req, 'tip.delete', { type: 'tip', id });
    res.status(204).end();
  } catch (e) { next(e); }
});

// ---------- support directory (food support, financial aid, counselling, emergency) ----------
const RESOURCE_COLS = `id, name, type, institution, contact, latitude::float8 AS latitude, longitude::float8 AS longitude, is_active AS "isActive"`;

contentRouter.get('/resources', async (_req, res, next) => {
  try {
    const { rows } = await query<SupportResource>(`SELECT ${RESOURCE_COLS} FROM support_resources ORDER BY type, name`);
    res.json({ resources: rows });
  } catch (e) { next(e); }
});

contentRouter.post('/resources', adminWriteLimiter, validate({ body: resourceInput }), async (req, res, next) => {
  try {
    const r = req.body as Omit<SupportResource, 'id'> & { isActive: boolean };
    const { rows: [row] } = await query<SupportResource>(
      `INSERT INTO support_resources (name, type, institution, contact, latitude, longitude, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${RESOURCE_COLS}`,
      [r.name, r.type, r.institution, r.contact, r.latitude, r.longitude, r.isActive]);
    await audit(req, 'resource.create', { type: 'support_resource', id: row!.id }, { name: r.name });
    res.status(201).json({ resource: row });
  } catch (e) {
    if ((e as { code?: string }).code === '23505') return next(badRequest('A support resource with this name already exists'));
    next(e);
  }
});

contentRouter.patch('/resources/:id', adminWriteLimiter, validate({ params: idParam, body: resourcePatch }), async (req, res, next) => {
  try {
    const p = req.body as Partial<SupportResource>;
    if (Object.keys(p).length === 0) throw badRequest('Nothing to update');
    const map = { name: 'name', type: 'type', institution: 'institution', contact: 'contact', isActive: 'is_active' } as const;
    const sets: string[] = ['updated_at = now()']; const vals: unknown[] = [req.params.id];
    for (const [k, col] of Object.entries(map)) {
      if (k in p) { vals.push(p[k as keyof typeof p]); sets.push(`${col} = $${vals.length}`); }
    }
    const { rows: [row] } = await query<SupportResource>(`UPDATE support_resources SET ${sets.join(', ')} WHERE id = $1 RETURNING ${RESOURCE_COLS}`, vals);
    if (!row) throw notFound('Support resource');
    await audit(req, 'resource.update', { type: 'support_resource', id: row.id }, { fields: Object.keys(p) });
    res.json({ resource: row });
  } catch (e) { next(e); }
});
