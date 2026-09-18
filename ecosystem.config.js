module.exports = {
  apps: [
    {
      name: 'cs2-hun-dc-bot',
      script: 'src/index.js',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 20,
      min_uptime: '20s',
      restart_delay: 5000,
      kill_timeout: 10000,
      watch: false,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
