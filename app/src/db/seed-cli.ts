/**
 * 开发环境种子 CLI 入口：供 pnpm db:seed 调用
 *
 * 种子逻辑必须**动态 import**：静态 import 会被提升到 `config()` 之前求值，
 * 而 `#/db/index` 在模块初始化时就用 `DATABASE_URL` 建连接池，接不到 env 会连库失败。
 */
import { config } from "dotenv";

config({ path: [".env.local", ".env"] });

const { seedDevData } = await import("./seed");

await seedDevData();
