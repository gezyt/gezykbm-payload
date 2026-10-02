import path from 'path'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'

import type { Args } from '../src/types.js'

import { mysqlAdapter } from '../src/index.js'

const dirname = path.dirname(fileURLToPath(import.meta.url))

export const DATABASES = {
  mariadb: process.env.MARIADB_URL ?? 'mysql://root:payload@127.0.0.1:3308/payload_test',
  mysql: process.env.MYSQL_URL ?? 'mysql://root:payload@127.0.0.1:3307/payload_test',
} as const

export type TestDB = keyof typeof DATABASES

export const makeConfig = (db: TestDB, adapterArgs: Partial<Args> = {}) =>
  buildConfig({
    collections: [
      {
        slug: 'categories',
        fields: [
          { name: 'name', type: 'text', required: true },
          { name: 'posts', type: 'join', collection: 'posts', on: 'category' },
          {
            name: 'everything',
            type: 'join',
            collection: ['posts', 'custom-ids'],
            on: 'category',
          },
        ],
      },
      {
        slug: 'posts',
        fields: [
          { name: 'title', type: 'text', required: true },
          { name: 'slug', type: 'text', index: true, unique: true },
          { name: 'summary', type: 'text', localized: true },
          { name: 'views', type: 'number', defaultValue: 0 },
          { name: 'ratings', type: 'number', hasMany: true },
          { name: 'keywords', type: 'text', hasMany: true },
          { name: 'publishedAt', type: 'date' },
          { name: 'featured', type: 'checkbox', defaultValue: false },
          {
            name: 'status',
            type: 'select',
            defaultValue: 'draft',
            options: ['draft', 'review', 'published'],
          },
          { name: 'tags', type: 'select', hasMany: true, options: ['news', 'tech', 'life'] },
          { name: 'category', type: 'relationship', relationTo: 'categories' },
          { name: 'related', type: 'relationship', hasMany: true, relationTo: 'posts' },
          { name: 'ref', type: 'relationship', relationTo: ['categories', 'posts'] },
          { name: 'cover', type: 'upload', relationTo: 'media' },
          {
            name: 'meta',
            type: 'group',
            fields: [
              { name: 'description', type: 'textarea' },
              { name: 'notes', type: 'text', defaultValue: 'none' },
            ],
          },
          {
            name: 'items',
            type: 'array',
            fields: [
              { name: 'label', type: 'text' },
              { name: 'qty', type: 'number' },
              { name: 'sub', type: 'array', fields: [{ name: 'value', type: 'text' }] },
            ],
          },
          {
            name: 'layout',
            type: 'blocks',
            blocks: [
              { slug: 'hero', fields: [{ name: 'heading', type: 'text' }] },
              {
                slug: 'content',
                fields: [
                  { name: 'body', type: 'textarea' },
                  { name: 'links', type: 'array', fields: [{ name: 'url', type: 'text' }] },
                ],
              },
            ],
          },
          { name: 'data', type: 'json' },
          { name: 'location', type: 'point' },
        ],
        versions: { drafts: true, maxPerDoc: 10 },
      },
      {
        slug: 'media',
        fields: [{ name: 'alt', type: 'text' }],
        upload: { staticDir: path.resolve(dirname, '.media') },
      },
      {
        slug: 'custom-ids',
        fields: [
          { name: 'id', type: 'text' },
          { name: 'label', type: 'text' },
          { name: 'category', type: 'relationship', relationTo: 'categories' },
        ],
      },
    ],
    db: mysqlAdapter({
      pool: { connectionLimit: 5, uri: DATABASES[db] },
      push: true,
      ...adapterArgs,
    }),
    globals: [
      {
        slug: 'settings',
        fields: [
          { name: 'siteName', type: 'text' },
          { name: 'highlight', type: 'relationship', relationTo: 'posts' },
        ],
        versions: true,
      },
    ],
    jobs: {
      tasks: [
        {
          slug: 'touchPost',
          handler: async ({ input, req }) => {
            await req.payload.update({
              id: (input as { id: number }).id,
              collection: 'posts',
              data: { views: 999 },
              req,
            })
            return { output: {} }
          },
          inputSchema: [{ name: 'id', type: 'number', required: true }],
        },
      ],
    },
    localization: { defaultLocale: 'en', fallback: true, locales: ['en', 'fr'] },
    secret: 'test-secret',
    telemetry: false,
    typescript: { autoGenerate: false },
  })
