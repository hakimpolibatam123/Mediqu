import { z } from 'zod';
import { createMasterCrud } from '../../lib/master-crud.js';
import { requiredText, optionalText, optionalPhone, checkbox } from '../../lib/validation.js';

export const doctorSchema = z.object({
  name: requiredText('Nama dokter', 150),
  sip_number: optionalText('Nomor SIP', 100),
  practice_place: optionalText('Tempat praktik', 255),
  phone: optionalPhone(),
  is_active: checkbox(),
});

export default createMasterCrud({
  menuKey: 'dokter',
  basePath: '/dokter',
  table: 'doctors',
  labels: { singular: 'dokter', title: 'Dokter', icon: 'stethoscope', empty: 'Belum ada data dokter.' },
  fields: [
    { name: 'name', label: 'Nama dokter', type: 'text', required: true, maxlength: 150, placeholder: 'Contoh: dr. Andi Pratama, Sp.A' },
    { name: 'sip_number', label: 'Nomor SIP', type: 'text', maxlength: 100 },
    { name: 'phone', label: 'Telepon', type: 'tel', maxlength: 30 },
    { name: 'practice_place', label: 'Tempat praktik', type: 'textarea', maxlength: 255, full: true },
  ],
  columns: [
    { name: 'name', label: 'Nama dokter', primary: true },
    { name: 'sip_number', label: 'No. SIP' },
    { name: 'practice_place', label: 'Tempat praktik' },
    { name: 'phone', label: 'Telepon' },
  ],
  searchColumns: ['name', 'sip_number', 'practice_place'],
  schema: doctorSchema,
});
