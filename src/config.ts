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
  PUSH_TOKEN: string;
  WECOM_API_BASE: string;
  WECOM_WEBHOOK_KEY: string;
  WECOM_CORP_ID: string;
  WECOM_CORP_SECRET: string;
  WECOM_AGENT_ID: string;
  WECOM_TO_USER: string;
  WECOM_PUSH_SOURCES: string;
  WECOM_PUSH_TIMES: string;
  WECOM_PUSH_LIMIT: number;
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
  PUSH_TOKEN: getEnvVariable("PUSH_TOKEN") || "",
  WECOM_API_BASE: getEnvVariable("WECOM_API_BASE") || "https://qyapi.weixin.qq.com",
  WECOM_WEBHOOK_KEY: getEnvVariable("WECOM_WEBHOOK_KEY") || "",
  WECOM_CORP_ID: getEnvVariable("WECOM_CORP_ID") || "",
  WECOM_CORP_SECRET: getEnvVariable("WECOM_CORP_SECRET") || "",
  WECOM_AGENT_ID: getEnvVariable("WECOM_AGENT_ID") || "",
  WECOM_TO_USER: getEnvVariable("WECOM_TO_USER") || "@all",
  WECOM_PUSH_SOURCES: getEnvVariable("WECOM_PUSH_SOURCES") || "",
  WECOM_PUSH_TIMES: getEnvVariable("WECOM_PUSH_TIMES") || "",
  WECOM_PUSH_LIMIT: getNumericEnvVariable("WECOM_PUSH_LIMIT", 10),
};
