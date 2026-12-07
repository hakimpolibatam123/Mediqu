import { z } from 'zod';
import { createMasterCrud } from '../../lib/master-crud.js';
import { requiredText, optionalText, optionalPhone, optionalEmail, intWithDefault, checkbox } from '../../lib/validation.js';

export const supplierSchema = z.object({
  name: requiredText('Nama supplier', 150),
  license_number: optionalText('Nomor izin', 100),
  address: optionalText('Alamat', 255),
  phone: optionalPhone(),
  email: optionalEmail(),
  payment_term_days: intWithDefault('Termin pembayaran', 30, { min: 0, max: 365 }),
  is_active: checkbox(),
});

export default createMasterCrud({
  menuKey: 'supplier',
  basePath: '/supplier',
  table: 'suppliers',
  labels: { singular: 'supplier', title: 'Supplier', icon: 'truck', empty: 'Belum ada supplier (PBF).' },
  fields: [
    { name: 'name', label: 'Nama supplier (PBF)', type: 'text', required: true, maxlength: 150, placeholder: 'Contoh: PT Kimia Farma Trading' },
    { name: 'license_number', label: 'Nomor izin PBF', type: 'text', maxlength: 100 },
    { name: 'phone', label: 'Telepon', type: 'tel', maxlength: 30, placeholder: '021-1234567' },
    { name: 'email', label: 'Email', type: 'email', maxlength: 150 },
    {
      name: 'payment_term_days',
      label: 'Termin pembayaran (hari)',
      type: 'number',
      min: 0,
      max: 365,
      default: 30,
      hint: 'Dipakai untuk menghitung tanggal jatuh tempo faktur.',
    },
    { name: 'address', label: 'Alamat', type: 'textarea', maxlength: 255, full: true },
  ],
  columns: [
    { name: 'name', label: 'Nama supplier', primary: true },
    { name: 'license_number', label: 'No. izin' },
    { name: 'phone', label: 'Telepon' },
    { name: 'payment_term_days', label: 'Termin', format: 'days' },
  ],
  searchColumns: ['name', 'license_number', 'phone', 'email'],
  schema: supplierSchema,
});
