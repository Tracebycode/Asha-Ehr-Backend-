import { Pool } from "pg";

const pool = new Pool({
  host: process.env.host,
  port: process.env.port ? Number(process.env.port) : undefined,
  database: process.env.database,
  user: process.env.user,
  password: process.env.EHR_db_password,
  ssl: {
    rejectUnauthorized: false,
  },
});

export default pool;
