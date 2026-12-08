import type { NextConfig } from "next";

const config: NextConfig = {
  outputFileTracingIncludes: {
    "/*": ["./data/mark-six.json"],
  },
};

export default config;
