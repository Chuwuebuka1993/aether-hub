export function createMemoryTools(store) {
  if (!store || typeof store.create !== 'function' || typeof store.list !== 'function' ||
      typeof store.get !== 'function' || typeof store.delete !== 'function') {
    throw new TypeError('AFA memory tools require a durable memory store.');
  }
  return [
    {
      name: 'memory.search',
      description: 'Search the authenticated owner’s saved AFA project memories and engineering notes.',
      permission: 'read',
      schema: {
        type: 'object',
        properties: {
          query: { type: 'string', maxLength: 200 },
          limit: { type: 'integer' }
        },
        required: [],
        additionalProperties: false
      },
      handler: async ({ query, limit }, context) => store.list(context.ownerId, { query, limit })
        .map(({ id, title, content, tags, updatedAt }) => ({
          id, title, excerpt: content.slice(0, 1200), tags, updatedAt
        }))
    },
    {
      name: 'memory.save',
      description: 'Save a durable project fact, engineering decision or user-approved note to AFA Memory.',
      permission: 'write',
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 120 },
          content: { type: 'string', minLength: 1, maxLength: 20000 },
          tags: { type: 'array', maxItems: 12, items: { type: 'string', minLength: 1, maxLength: 40 } }
        },
        required: ['title', 'content'],
        additionalProperties: false
      },
      approvalSummary: ({ title, content }) => 'Save AFA memory: ' + title + ' (' + content.length + ' characters)',
      handler: async ({ title, content, tags = [] }, context) => {
        const saved = store.create({ ownerId: context.ownerId, title, content, tags });
        return { id: saved.id, title: saved.title, tags: saved.tags, savedAt: saved.createdAt };
      }
    },
    {
      name: 'memory.delete',
      description: 'Delete one saved AFA memory belonging to the authenticated owner.',
      permission: 'write',
      schema: {
        type: 'object',
        properties: { id: { type: 'string', minLength: 10, maxLength: 80 } },
        required: ['id'],
        additionalProperties: false
      },
      approvalSummary: ({ id }) => 'Delete saved AFA memory ' + id,
      handler: async ({ id }, context) => {
        if (!store.delete(id, context.ownerId)) throw new Error('Memory record not found.');
        return { deleted: true, id };
      }
    }
  ];
}
