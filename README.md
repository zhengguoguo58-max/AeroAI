# AERO AI

本地运行的桌面 AI 聊天应用，Electron + React + TypeScript。

## 功能

- **本地模型对话**：接本地 Ollama，用 Qwen3.5-9B（qwen-heretic）聊天，数据不出本机
- **数据位置自由选择**：设置页可改数据盘，迁移带备份与进度，目标盘不足 8GB 不让迁
- **MCP 支持**：设置页可自加 MCP 服务，预置文件服务与 Desktop Commander，默认全关；文件服务默认只允许 `D:\AEROAI`，写操作主进程弹窗确认
- **模型工具调用**：模型可直接调用 MCP 工具

## 开发

```bash
npm install
npm run dev        # 开发模式
npm run build:win  # 打包 Windows 安装包
npm run build:mac  # 打包 macOS
npm run build:linux # 打包 Linux
```

## 首次使用

1. 安装后首次打开会自动准备 Ollama 运行时
2. 模型可从 Hugging Face 下载（约 6.8GB），或选择本地 GGUF 文件
3. 自带 Ollama 模型目录随数据位置走，另有独立的 `E:\ollama-models` 不受影响

## 版本

当前版本：**1.3.0**

设计方案见 `aero-ai-design-plan修改版.pdf`。
