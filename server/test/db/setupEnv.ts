import { TEST_DB, TEST_ROLE, TEST_ROLE_PASSWORD } from './globalSetup';

const admin = new URL(process.env.TEST_DATABASE_URL!);
const app = new URL(admin.toString());
app.username = TEST_ROLE;
app.password = TEST_ROLE_PASSWORD;
app.pathname = `/${TEST_DB}`;

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = app.toString();
process.env.JWT_SECRET = 'test-secret-that-is-long-enough-0123456789';
process.env.COOKIE_SECURE = 'false';
process.env.CLIENT_ORIGINS = 'http://localhost:5173';
process.env.LOG_LEVEL = process.env.DEBUG_LOG ?? 'silent';

const adminDb = new URL(admin.toString());
adminDb.pathname = `/${TEST_DB}`;
/** A superuser connection to the test database, for checks that must see every company. */
process.env.TEST_ADMIN_DB_URL = adminDb.toString();
process.env.STORAGE_DIR = '/tmp/gh-test-storage';
// A fixed test key for the payment keys MoMo keeps encrypted (never used outside tests).
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString('base64');
