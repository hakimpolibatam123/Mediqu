import { z } from 'zod';

export const loginSchema = z.object({
  username: z.string().trim().min(1, 'Username wajib diisi').max(50, 'Username terlalu panjang'),
  password: z.string().min(1, 'Password wajib diisi').max(200, 'Password terlalu panjang'),
});

export const changePasswordSchema = z
  .object({
    current_password: z.string().min(1, 'Password saat ini wajib diisi'),
    new_password: z
      .string()
      .min(8, 'Password baru minimal 8 karakter')
      .max(72, 'Password baru maksimal 72 karakter')
      .regex(/[A-Za-z]/, 'Password baru harus mengandung huruf')
      .regex(/\d/, 'Password baru harus mengandung angka'),
    confirm_password: z.string(),
  })
  .refine((d) => d.new_password === d.confirm_password, {
    path: ['confirm_password'],
    message: 'Konfirmasi password tidak sama',
  })
  .refine((d) => d.new_password !== d.current_password, {
    path: ['new_password'],
    message: 'Password baru harus berbeda dari password saat ini',
  });

export const changePinSchema = z
  .object({
    current_password: z.string().min(1, 'Password wajib diisi untuk mengubah PIN'),
    pin: z.string().regex(/^\d{6}$/, 'PIN harus 6 digit angka'),
    confirm_pin: z.string(),
  })
  .refine((d) => d.pin === d.confirm_pin, { path: ['confirm_pin'], message: 'Konfirmasi PIN tidak sama' })
  .refine((d) => !/^(\d)\1{5}$/.test(d.pin) && !['123456', '654321'].includes(d.pin), {
    path: ['pin'],
    message: 'PIN terlalu mudah ditebak',
  });

export { fieldErrors } from '../../lib/validation.js';
