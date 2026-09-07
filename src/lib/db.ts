import { Pool } from "pg";

const pool = new Pool({
  connectionString: process.env.EHR_DB_URL,
  ssl: {
    rejectUnauthorized: false,
  }
});
//hello

export default pool;
