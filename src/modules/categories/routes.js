import { z } from 'zod';
import { createMasterCrud } from '../../lib/master-crud.js';
import { requiredText, checkbox } from '../../lib/validation.js';

export const categorySchema = z.object({
  name: requiredText('Nama kategori', 100),
  is_active: checkbox(),
});

export default createMasterCrud({
  menuKey: 'kategori',
  basePath: '/kategori',
  table: 'categories',
  labels: { singular: 'kategori', title: 'Kategori', icon: 'tags', empty: 'Belum ada kategori.' },
  fields: [
    { name: 'name', label: 'Nama kategori', type: 'text', required: true, maxlength: 100, placeholder: 'Contoh: Antibiotik' },
  ],
  columns: [{ name: 'name', label: 'Nama kategori', primary: true }],
  searchColumns: ['name'],
  schema: categorySchema,
  uniqueMessages: { uq_categories_name: { field: 'name', message: 'Kategori dengan nama ini sudah ada.' } },
});
