import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { PUBLIC_DIR, VIEWS_DIR, NODE_MODULES_DIR } from './config/paths.js';
import { sessionGate } from './config/session.js';
import { dbReadyGate, notFoundHandler, errorHandler } from './middleware/errors.js';
import { loadUser, enforcePasswordChange } from './middleware/auth.js';
import { csrf } from './middleware/csrf.js';
import { locals, baseLocals } from './middleware/locals.js';
import authRoutes from './modules/auth/routes.js';
import dashboardRoutes from './modules/dashboard/routes.js';
import productRoutes from './modules/products/routes.js';
import categoryRoutes from './modules/categories/routes.js';
import supplierRoutes from './modules/suppliers/routes.js';
import doctorRoutes from './modules/doctors/routes.js';
import purchasingRoutes from './modules/purchasing/routes.js';
import inventoryRoutes from './modules/inventory/routes.js';
import posRoutes from './modules/pos/routes.js';
import salesRoutes from './modules/sales/routes.js';
import placeholderRoutes from './modules/placeholders/routes.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 'loopback'); // di belakang Apache XAMPP (reverse proxy lokal)
  app.set('views', VIEWS_DIR);
  app.set('view engine', 'ejs');
  baseLocals(app);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
        },
      },
      // Aplikasi dilayani lewat http di jaringan lokal: HSTS & COOP tidak berlaku/menimbulkan peringatan.
      strictTransportSecurity: false,
      crossOriginOpenerPolicy: false,
    }),
  );

  // File statis dilayani sebelum sesi/DB agar halaman "Menunggu database" tetap bergaya.
  app.use(express.static(PUBLIC_DIR, { maxAge: '1h', index: false }));
  app.use(
    '/vendor/plus-jakarta-sans',
    express.static(path.join(NODE_MODULES_DIR, '@fontsource', 'plus-jakarta-sans'), { maxAge: '7d', index: false }),
  );

  app.use(dbReadyGate);
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(sessionGate);
  app.use(loadUser);
  app.use(locals); // sebelum csrf, agar error CSRF tetap bisa dirender/di-flash
  app.use(csrf);
  app.use(enforcePasswordChange);

  app.use(authRoutes);
  app.use(dashboardRoutes);
  app.use(productRoutes);
  app.use(categoryRoutes);
  app.use(supplierRoutes);
  app.use(doctorRoutes);
  app.use(purchasingRoutes);
  app.use(inventoryRoutes);
  app.use(posRoutes);
  app.use(salesRoutes);
  app.use(placeholderRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
