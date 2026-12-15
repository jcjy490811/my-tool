使用说明 (Mac / Windows 通用)
============================

0. 如何打开命令行
   - Mac: 按 Command + 空格，输入 "终端" (Terminal)，回车。
   - Windows: 按 Win + R，输入 "cmd"，回车；或按 Windows 键搜索 "PowerShell"。
   - Windows 小技巧: 在文件资源管理器中打开 automate-vote 文件夹，点击地址栏，
     输入 "cmd" 回车，会直接在该文件夹打开命令行 (可跳过 cd 步骤)。

1. 安装 Node.js (LTS 版本): https://nodejs.org ，安装后重新打开命令行。
   检查: node -v

2. 首次安装依赖 (只需一次):
   cd /path/to/automate-vote        (Windows: cd C:\path\to\automate-vote)
   npm init -y                      (如果已有 package.json 可跳过)
   npm i playwright
   npx playwright install chromium

3. 在`automate-vote`文件夹下面 email.json里面配置需要运行的邮箱和密码，格式如下：
      [
        { "email": "MarleneAbrahamson008919@outlook.com", "password": "bouzzd432023" },
        { "email": "JoanMassoglia59301@outlook.com", "password": "dyyxw850735" }
      ]

   在命令行输入运行:
   node vote-script.js

注意事项
--------
- 脚本复制到新文件夹后，需要在该文件夹重新执行 "npm i playwright"，
  否则会报错 "Cannot find module 'playwright'"。
- 脚本读取的 JSON 文件 (如 email.json) 需要一起复制到该文件夹。
- 含有密码的文件 (email.json) 不要上传到公开仓库，请加入 .gitignore。
- Windows 的 PowerShell 如果提示 "禁止运行脚本"，执行一次:
  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
  或者改用命令提示符 (cmd)。
