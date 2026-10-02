import type { Payload } from 'payload'

import { BasePayload, ValidationError } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { makeConfig, type TestDB } from '../config.js'

const dbs: TestDB[] = process.env.TEST_DB ? [process.env.TEST_DB as TestDB] : ['mysql', 'mariadb']

describe.each(dbs)('payload-db-mysql (%s)', (db) => {
  let payload: Payload
  let categoryID: number | string
  let otherCategoryID: number | string

  beforeAll(async () => {
    payload = await new BasePayload().init({ config: makeConfig(db) })

    const cat = await payload.create({ collection: 'categories', data: { name: 'Tech' } })
    const other = await payload.create({ collection: 'categories', data: { name: 'Life' } })
    categoryID = cat.id
    otherCategoryID = other.id
  })

  afterAll(async () => {
    await payload?.destroy()
  })

  it('pushing an unchanged schema again is a no-op', async () => {
    const adapter = payload.db as any
    const { statementsToExecute, warnings } = await adapter
      .requireDrizzleKit()
      .pushSchema(adapter.schema, adapter.drizzle)

    expect(warnings).toEqual([])
    expect(statementsToExecute).toEqual([])
  })

  describe('crud', () => {
    it('round-trips every field type', async () => {
      const publishedAt = '2024-05-06T07:08:09.123Z'

      const doc = await payload.create({
        collection: 'posts',
        data: {
          title: 'All fields',
          slug: 'all-fields',
          summary: 'English summary',
          views: 42.5,
          ratings: [5, 3, 4],
          keywords: ['alpha', 'beta'],
          publishedAt,
          featured: true,
          status: 'published',
          tags: ['news', 'tech'],
          category: categoryID,
          ref: { relationTo: 'categories', value: otherCategoryID },
          meta: { description: 'x'.repeat(5000) },
          items: [
            { label: 'one', qty: 1, sub: [{ value: 'a' }, { value: 'b' }] },
            { label: 'two', qty: 2 },
            { label: 'three', qty: 3 },
          ],
          layout: [
            { blockType: 'hero', heading: 'Hi' },
            { blockType: 'content', body: 'Body', links: [{ url: 'https://a' }] },
            { blockType: 'hero', heading: 'Bye' },
          ],
          data: { nested: { count: 3, list: [{ name: 'x' }, { name: 'y' }] }, flag: true },
          location: [2.35, 48.85],
        },
      })

      const found = await payload.findByID({ id: doc.id, collection: 'posts', depth: 1 })

      expect(found.title).toBe('All fields')
      expect(found.summary).toBe('English summary')
      expect(found.views).toBe(42.5)
      expect(found.ratings).toEqual([5, 3, 4])
      expect(found.keywords).toEqual(['alpha', 'beta'])
      expect(found.publishedAt).toBe(publishedAt)
      expect(found.featured).toBe(true)
      expect(found.status).toBe('published')
      expect(found.tags).toEqual(['news', 'tech'])
      expect((found.category as any).name).toBe('Tech')
      expect((found.ref as any).relationTo).toBe('categories')
      expect((found.ref as any).value.name).toBe('Life')
      expect(found.meta.description).toHaveLength(5000)
      expect(found.meta.notes).toBe('none')
      expect(found.items.map((i: any) => i.label)).toEqual(['one', 'two', 'three'])
      expect(found.items[0].sub.map((s: any) => s.value)).toEqual(['a', 'b'])
      expect(found.layout.map((b: any) => b.blockType)).toEqual(['hero', 'content', 'hero'])
      expect(found.layout[1].links[0].url).toBe('https://a')
      expect(found.data).toEqual({
        flag: true,
        nested: { count: 3, list: [{ name: 'x' }, { name: 'y' }] },
      })
      expect(found.location).toEqual([2.35, 48.85])
      expect(typeof found.createdAt).toBe('string')
      expect(found.createdAt).toMatch(/Z$/)
    })

    it('updates arrays, blocks and hasMany fields', async () => {
      const doc = await payload.create({
        collection: 'posts',
        data: { title: 'Update me', items: [{ label: 'a' }], ratings: [1] },
      })

      const updated = await payload.update({
        id: doc.id,
        collection: 'posts',
        data: {
          title: 'Updated',
          items: [{ label: 'b' }, { label: 'c' }],
          layout: [{ blockType: 'hero', heading: 'new' }],
          ratings: [9, 8],
        },
      })

      expect(updated.title).toBe('Updated')
      expect(updated.items.map((i: any) => i.label)).toEqual(['b', 'c'])
      expect(updated.layout[0].heading).toBe('new')
      expect(updated.ratings).toEqual([9, 8])
    })

    it('keeps the order of large and reordered arrays and relationships', async () => {
      const labels = Array.from({ length: 60 }, (_, i) => `item-${i}`)
      const related = []
      for (let i = 0; i < 5; i++) {
        related.push((await payload.create({ collection: 'posts', data: { title: `rel-${i}` } })).id)
      }

      const doc = await payload.create({
        collection: 'posts',
        data: { title: 'Ordered', items: labels.map((label) => ({ label })), related },
      })

      const reversed = await payload.update({
        id: doc.id,
        collection: 'posts',
        data: {
          items: [...doc.items].reverse(),
          related: [...related].reverse(),
        },
        depth: 0,
      })

      expect(reversed.items.map((i: any) => i.label)).toEqual([...labels].reverse())
      expect(reversed.related).toEqual([...related].reverse())

      const found = await payload.find({
        collection: 'posts',
        depth: 0,
        where: { id: { equals: doc.id } },
      })
      expect(found.docs[0].items.map((i: any) => i.label)).toEqual([...labels].reverse())
    })

    it('updates simple fields through the optimized path', async () => {
      const doc = await payload.create({ collection: 'posts', data: { title: 'Fast', views: 1 } })

      const updated = await payload.update({
        id: doc.id,
        collection: 'posts',
        data: { views: 2 },
      })

      expect(updated.views).toBe(2)
      expect(updated.title).toBe('Fast')
    })

    it('stores localized values per locale', async () => {
      const doc = await payload.create({
        collection: 'posts',
        data: { title: 'Localized', summary: 'Hello' },
        locale: 'en',
      })

      await payload.update({
        id: doc.id,
        collection: 'posts',
        data: { summary: 'Bonjour' },
        locale: 'fr',
      })

      const en = await payload.findByID({ id: doc.id, collection: 'posts', locale: 'en' })
      const fr = await payload.findByID({ id: doc.id, collection: 'posts', locale: 'fr' })
      const all = await payload.findByID({ id: doc.id, collection: 'posts', locale: 'all' })

      expect(en.summary).toBe('Hello')
      expect(fr.summary).toBe('Bonjour')
      expect(all.summary).toEqual({ en: 'Hello', fr: 'Bonjour' })
    })

    it('updateMany and deleteMany by where', async () => {
      await payload.create({ collection: 'posts', data: { title: 'bulk', slug: 'bulk-1' } })
      await payload.create({ collection: 'posts', data: { title: 'bulk', slug: 'bulk-2' } })

      const updated = await payload.update({
        collection: 'posts',
        data: { status: 'review' },
        where: { title: { equals: 'bulk' } },
      })
      expect(updated.docs).toHaveLength(2)
      expect(updated.docs.every((d: any) => d.status === 'review')).toBe(true)

      const deleted = await payload.delete({
        collection: 'posts',
        where: { title: { equals: 'bulk' } },
      })
      expect(deleted.docs).toHaveLength(2)

      const { totalDocs } = await payload.count({
        collection: 'posts',
        where: { title: { equals: 'bulk' } },
      })
      expect(totalDocs).toBe(0)
    })

    it('rejects duplicate unique values with a ValidationError', async () => {
      await payload.create({ collection: 'posts', data: { title: 'u1', slug: 'unique-slug' } })

      await expect(
        payload.create({ collection: 'posts', data: { title: 'u2', slug: 'unique-slug' } }),
      ).rejects.toBeInstanceOf(ValidationError)
    })

    it('supports custom text IDs', async () => {
      const doc = await payload.create({
        collection: 'custom-ids',
        data: { id: 'my-custom-id', label: 'Custom' },
      })
      expect(doc.id).toBe('my-custom-id')

      const found = await payload.findByID({ id: 'my-custom-id', collection: 'custom-ids' })
      expect(found.label).toBe('Custom')
    })
  })

  describe('queries', () => {
    beforeAll(async () => {
      for (let i = 1; i <= 12; i++) {
        await payload.create({
          collection: 'posts',
          data: {
            title: `Query ${String(i).padStart(2, '0')}`,
            views: i * 10,
            category: i % 2 ? categoryID : otherCategoryID,
            tags: i % 3 === 0 ? ['life'] : ['tech'],
            publishedAt: new Date(Date.UTC(2024, 0, i)).toISOString(),
            data: { score: i, label: i % 2 ? 'Odd' : 'Even' },
            keywords: [`kw${i}`],
          },
        })
      }
    })

    const where = (w: any) =>
      payload.find({ collection: 'posts', limit: 100, where: { title: { like: 'Query' }, ...w } })

    it('equals / not_equals / in / not_in', async () => {
      expect((await where({ views: { equals: 30 } })).totalDocs).toBe(1)
      expect((await where({ views: { not_equals: 30 } })).totalDocs).toBe(11)
      expect((await where({ views: { in: [10, 20, 999] } })).totalDocs).toBe(2)
      expect((await where({ views: { not_in: [10, 20] } })).totalDocs).toBe(10)
    })

    it('comparisons on numbers and dates', async () => {
      expect((await where({ views: { greater_than: 100 } })).totalDocs).toBe(2)
      expect((await where({ views: { less_than_equal: 30 } })).totalDocs).toBe(3)
      expect(
        (await where({ publishedAt: { greater_than: '2024-01-10T00:00:00.000Z' } })).totalDocs,
      ).toBe(2)
    })

    it('like and contains are case-insensitive', async () => {
      // `like` matches every word anywhere: "query" and "0" (01-09 and 10)
      expect((await where({ title: { like: 'query 0' } })).totalDocs).toBe(10)
      expect((await where({ title: { contains: 'UERY 1' } })).totalDocs).toBe(3)
    })

    it('exists', async () => {
      expect((await where({ slug: { exists: false } })).totalDocs).toBe(12)
      expect((await where({ publishedAt: { exists: true } })).totalDocs).toBe(12)
    })

    it('relationship, hasMany select and hasMany text', async () => {
      expect((await where({ category: { equals: categoryID } })).totalDocs).toBe(6)
      expect((await where({ 'category.name': { equals: 'Life' } })).totalDocs).toBe(6)
      expect((await where({ tags: { in: ['life'] } })).totalDocs).toBe(4)
      expect((await where({ keywords: { equals: 'kw7' } })).totalDocs).toBe(1)
    })

    it('and / or', async () => {
      const result = await where({
        or: [{ views: { equals: 10 } }, { views: { equals: 120 } }],
      })
      expect(result.totalDocs).toBe(2)
    })

    it('JSON path queries', async () => {
      expect((await where({ 'data.score': { equals: 5 } })).totalDocs).toBe(1)
      expect((await where({ 'data.label': { equals: 'Odd' } })).totalDocs).toBe(6)
      expect((await where({ 'data.label': { like: 'Ev' } })).totalDocs).toBe(6)
      expect((await where({ 'data.score': { in: [1, 2, 3] } })).totalDocs).toBe(3)
      expect((await where({ 'data.missing': { exists: false } })).totalDocs).toBe(12)
    })

    it('sorts and paginates', async () => {
      const page = await payload.find({
        collection: 'posts',
        limit: 5,
        page: 2,
        sort: '-views',
        where: { title: { like: 'Query' } },
      })

      expect(page.totalDocs).toBe(12)
      expect(page.totalPages).toBe(3)
      expect(page.docs.map((d: any) => d.views)).toEqual([70, 60, 50, 40, 30])
    })

    it('sorts by a related field', async () => {
      const result = await payload.find({
        collection: 'posts',
        limit: 1,
        sort: 'category.name',
        where: { title: { like: 'Query' } },
      })
      expect((result.docs[0].category as any).name).toBe('Life')
    })

    it('counts', async () => {
      const { totalDocs } = await payload.count({
        collection: 'posts',
        where: { title: { like: 'Query' }, 'category.name': { equals: 'Tech' } },
      })
      expect(totalDocs).toBe(6)
    })

    it('populates join fields', async () => {
      const category = await payload.findByID({
        id: categoryID,
        collection: 'categories',
        joins: { posts: { limit: 3, sort: 'title' } },
      })

      const posts = category.posts as any
      expect(posts.docs).toHaveLength(3)
      expect(posts.hasNextPage).toBe(true)
      expect(posts.docs.map((d: any) => d.title)).toEqual(['All fields', 'Query 01', 'Query 03'])

      const page2 = await payload.findByID({
        id: categoryID,
        collection: 'categories',
        depth: 0,
        joins: { posts: { count: true, limit: 2, page: 2, sort: '-views', where: { title: { like: 'Query' } } } },
      })
      const page2Posts = page2.posts as any
      expect(page2Posts.totalDocs).toBe(6)
      expect(page2Posts.docs).toHaveLength(2)
    })

    it('populates polymorphic join fields', async () => {
      await payload.create({
        collection: 'custom-ids',
        data: { id: `joined-${db}`, label: 'Joined', category: otherCategoryID },
      })

      const category = await payload.findByID({
        id: otherCategoryID,
        collection: 'categories',
        depth: 0,
        joins: { everything: { count: true, limit: 50, sort: '-createdAt' } },
      })

      const everything = category.everything as any
      expect(everything.docs[0]).toEqual({ relationTo: 'custom-ids', value: `joined-${db}` })
      expect(everything.docs.length).toBe(everything.totalDocs)
      expect(everything.docs.filter((d: any) => d.relationTo === 'posts').length).toBeGreaterThanOrEqual(6)
    })

    it('findDistinct', async () => {
      const result = await payload.findDistinct({
        collection: 'posts',
        field: 'status',
        where: { title: { like: 'Query' } },
      })
      expect(result.values.map((v: any) => v.status)).toEqual(['draft'])
    })
  })

  describe('versions and drafts', () => {
    it('saves drafts and publishes', async () => {
      const doc = await payload.create({
        collection: 'posts',
        data: { title: 'Versioned', _status: 'published' },
      })

      await payload.update({
        id: doc.id,
        collection: 'posts',
        data: { title: 'Versioned draft' },
        draft: true,
      })

      const published = await payload.findByID({ id: doc.id, collection: 'posts' })
      const draft = await payload.findByID({ id: doc.id, collection: 'posts', draft: true })

      expect(published.title).toBe('Versioned')
      expect(draft.title).toBe('Versioned draft')

      const versions = await payload.findVersions({
        collection: 'posts',
        where: { parent: { equals: doc.id } },
      })
      expect(versions.totalDocs).toBeGreaterThanOrEqual(2)

      const latest = versions.docs.filter((v: any) => v.latest)
      expect(latest).toHaveLength(1)

      const restored = await payload.restoreVersion({
        id: versions.docs[versions.docs.length - 1].id,
        collection: 'posts',
      })
      expect(restored.title).toBe('Versioned')
    })
  })

  describe('globals', () => {
    it('reads and updates a global with versions', async () => {
      const post = await payload.create({ collection: 'posts', data: { title: 'For global' } })

      await payload.updateGlobal({
        slug: 'settings',
        data: { highlight: post.id, siteName: 'Site' },
      })
      await payload.updateGlobal({ slug: 'settings', data: { siteName: 'Site 2' } })

      const settings = await payload.findGlobal({ slug: 'settings', depth: 1 })
      expect(settings.siteName).toBe('Site 2')
      expect((settings.highlight as any).title).toBe('For global')

      const versions = await payload.findGlobalVersions({ slug: 'settings' })
      expect(versions.totalDocs).toBe(2)
    })
  })

  describe('transactions', () => {
    it('rolls back on error', async () => {
      const req = { payload } as any
      await payload.db.beginTransaction().then((id) => {
        req.transactionID = id
      })

      await payload.create({ collection: 'posts', data: { title: 'Rolled back' }, req })
      await payload.db.rollbackTransaction(req.transactionID)

      const { totalDocs } = await payload.count({
        collection: 'posts',
        where: { title: { equals: 'Rolled back' } },
      })
      expect(totalDocs).toBe(0)
    })

    it('commits', async () => {
      const req = { payload } as any
      req.transactionID = await payload.db.beginTransaction()

      await payload.create({ collection: 'posts', data: { title: 'Committed' }, req })
      await payload.db.commitTransaction(req.transactionID)

      const { totalDocs } = await payload.count({
        collection: 'posts',
        where: { title: { equals: 'Committed' } },
      })
      expect(totalDocs).toBe(1)
    })
  })

  describe('uploads and jobs', () => {
    it('creates an upload and relates to it', async () => {
      const media = await payload.create({
        collection: 'media',
        data: { alt: 'pixel' },
        file: {
          name: `pixel-${db}.txt`,
          data: Buffer.from('hello'),
          mimetype: 'text/plain',
          size: 5,
        },
      })

      const post = await payload.create({
        collection: 'posts',
        data: { title: 'With cover', cover: media.id },
      })
      const found = await payload.findByID({ id: post.id, collection: 'posts', depth: 1 })
      expect((found.cover as any).alt).toBe('pixel')
    })

    it('queues and runs a job', async () => {
      const post = await payload.create({ collection: 'posts', data: { title: 'Job target' } })

      await payload.jobs.queue({ input: { id: post.id as number }, task: 'touchPost' })
      await payload.jobs.run()

      const found = await payload.findByID({ id: post.id, collection: 'posts' })
      expect(found.views).toBe(999)
    })
  })
})
