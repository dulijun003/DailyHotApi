import dotenv from "dotenv";

// 环境变量
dotenv.config();

export type Config = {
  PORT: number;
  DISALLOW_ROBOT: boolean;
  CACHE_TTL: number;
  REQUEST_TIMEOUT: number;
  ALLOWED_DOMAIN: string;
  ALLOWED_HOST: string;
  USE_LOG_FILE: boolean;
  RSS_MODE: boolean;
  REDIS_HOST: string;
  REDIS_PORT: number;
  REDIS_PASSWORD: string;
  // 企业微信机器人
  WECOM_CORP_ID: string;
  WECOM_CORP_SECRET: string;
  WECOM_KF_SECRET: string;
  WECOM_AGENT_ID: string;
  WECOM_TOKEN: string;
  WECOM_AES_KEY: string;
  WECOM_ADMIN_USER: string;
  WECOM_API_BASE: string;
  WECOM_AI_MODEL: string;
  WECOM_MAX_HISTORY: number;
  WECOM_MANUAL_TIMEOUT: number;
  WECOM_MESSAGE_EXPIRE: number;
  WECOM_BLOCK_WORDS: string[];
  WECOM_PROMPT_DIR: string;
  WECOM_DATA_DIR: string;
};

// 验证并提取环境变量
const getEnvVariable = (key: string): string | undefined => {
  const value = process.env[key];
  if (value === undefined) return undefined;
  return value;
};

// 将环境变量转换为数值
const getNumericEnvVariable = (key: string, defaultValue: number): number => {
  const value = getEnvVariable(key) ?? String(defaultValue);
  const parsedValue = parseInt(value, 10);
  if (isNaN(parsedValue)) return defaultValue;
  return parsedValue;
};

// 将环境变量转换为布尔值
const getBooleanEnvVariable = (key: string, defaultValue: boolean): boolean => {
  const value = getEnvVariable(key) ?? String(defaultValue);
  return value.toLowerCase() === "true";
};

// 创建配置对象
export const config: Config = {
  PORT: getNumericEnvVariable("PORT", 6688),
  DISALLOW_ROBOT: getBooleanEnvVariable("DISALLOW_ROBOT", true),
  CACHE_TTL: getNumericEnvVariable("CACHE_TTL", 3600),
  REQUEST_TIMEOUT: getNumericEnvVariable("REQUEST_TIMEOUT", 6000),
  ALLOWED_DOMAIN: getEnvVariable("ALLOWED_DOMAIN") || "*",
  ALLOWED_HOST: getEnvVariable("ALLOWED_HOST") || "imsyy.top",
  USE_LOG_FILE: getBooleanEnvVariable("USE_LOG_FILE", true),
  RSS_MODE: getBooleanEnvVariable("RSS_MODE", false),
  REDIS_HOST: getEnvVariable("REDIS_HOST") || "127.0.0.1",
  REDIS_PORT: getNumericEnvVariable("REDIS_PORT", 6379),
  REDIS_PASSWORD: getEnvVariable("REDIS_PASSWORD") || "",
  WECOM_CORP_ID: getEnvVariable("WECOM_CORP_ID") || "",
  WECOM_CORP_SECRET: getEnvVariable("WECOM_CORP_SECRET") || "",
  WECOM_KF_SECRET: getEnvVariable("WECOM_KF_SECRET") || "",
  WECOM_AGENT_ID: getEnvVariable("WECOM_AGENT_ID") || "",
  WECOM_TOKEN: getEnvVariable("WECOM_TOKEN") || "",
  WECOM_AES_KEY: getEnvVariable("WECOM_AES_KEY") || "",
  WECOM_ADMIN_USER: getEnvVariable("WECOM_ADMIN_USER") || "",
  WECOM_API_BASE: getEnvVariable("WECOM_API_BASE") || "https://qyapi.weixin.qq.com",
  WECOM_AI_MODEL: getEnvVariable("WECOM_AI_MODEL") || "claude-opus-5-5",
  WECOM_MAX_HISTORY: getNumericEnvVariable("WECOM_MAX_HISTORY", 20),
  WECOM_MANUAL_TIMEOUT: getNumericEnvVariable("WECOM_MANUAL_TIMEOUT", 3600),
  WECOM_MESSAGE_EXPIRE: getNumericEnvVariable("WECOM_MESSAGE_EXPIRE", 300),
  WECOM_BLOCK_WORDS: (getEnvVariable("WECOM_BLOCK_WORDS") || "")
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean),
  WECOM_PROMPT_DIR: getEnvVariable("WECOM_PROMPT_DIR") || "./prompts",
  WECOM_DATA_DIR: getEnvVariable("WECOM_DATA_DIR") || "./data",
};
