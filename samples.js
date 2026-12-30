/**
 * 内置演示样例：操作系统课程实验「Linux 进程与管道通信」
 * 两个样例共用同一份实验说明，仅运行日志不同：
 *   - success：逐步执行了全部 6 步，复现成功
 *   - failure : 漏掉了第 3 步「编译程序」，直接运行导致 No such file or directory
 *
 * 采用数组 join 形式，避免模板字符串与反引号/引号互相转义。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LabReproSamples = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SPEC = [
    '1. 检查编译环境：执行 `gcc --version`，输出包含 `gcc` 与版本号。',
    '2. 编写源程序：执行 `cat > pipe_demo.c << \'EOF\'`，保存源码文件 `pipe_demo.c`，其中调用 `pipe()` 创建管道并调用 `fork()` 创建子进程。',
    '3. 编译程序：执行 `gcc -Wall -o pipe_demo pipe_demo.c`，生成可执行文件 `pipe_demo`，输出不包含 `error` 与 `warning`。',
    '4. 运行程序：执行 `./pipe_demo`，输出包含 `child pid=` 与 `parent received:`。',
    '5. 观察系统调用：执行 `strace -f -e trace=clone,pipe,wait4 ./pipe_demo`，输出包含 `clone(`、`pipe(` 与 `wait4(`。',
    '6. 提交实验记录：执行 `git add pipe_demo.c` 与 `git commit -m "lab3"`，输出包含 `1 file changed`。'
  ].join('\n');

  const SUCCESS_LOG = [
    '$ gcc --version',
    'gcc (Ubuntu 11.4.0-1ubuntu1~22.04) 11.4.0',
    'Copyright (C) 2021 Free Software Foundation, Inc.',
    '$ cat > pipe_demo.c << \'EOF\'',
    '#include <unistd.h>',
    '#include <stdio.h>',
    'int main() { int fd[2]; pipe(fd); pid_t p = fork();',
    '  if (p == 0) { close(fd[0]); write(fd[1], "hello from child via pipe", 25); _exit(0); }',
    '  close(fd[1]); char buf[64]; read(fd[0], buf, 64);',
    '  printf("child pid=%d\\n", p); printf("parent received: %s\\n", buf); return 0; }',
    'EOF',
    '$ ls -l pipe_demo.c',
    '-rw-r--r-- 1 student student 612 Dec 24 10:12 pipe_demo.c',
    '$ gcc -Wall -o pipe_demo pipe_demo.c',
    '$ ls -l pipe_demo',
    '-rwxr-xr-x 1 student student 15992 Dec 24 10:13 pipe_demo',
    '$ ./pipe_demo',
    'child pid=24817',
    'parent received: hello from child via pipe',
    '$ strace -f -e trace=clone,pipe,wait4 ./pipe_demo',
    'pipe([3, 4])                            = 0',
    'clone(child_stack=NULL, flags=SIGCHLD)  = 24817',
    '[pid 24817] write(4, "hello from child via pipe", 25) = 25',
    'wait4(24817, [{WIFEXITED(s) && WEXITSTATUS(s) == 0}], 0, NULL) = 24817',
    '--- SIGCHLD {si_signo=SIGCHLD, si_code=CLD_EXITED} ---',
    'child pid=24817',
    'parent received: hello from child via pipe',
    '$ git add pipe_demo.c',
    '$ git commit -m "lab3"',
    '[main 8f3a21c] lab3',
    ' 1 file changed, 10 insertions(+)',
    ' create mode 100644 pipe_demo.c'
  ].join('\n');

  const FAILURE_LOG = [
    '$ gcc --version',
    'gcc (Ubuntu 11.4.0-1ubuntu1~22.04) 11.4.0',
    'Copyright (C) 2021 Free Software Foundation, Inc.',
    '$ cat > pipe_demo.c << \'EOF\'',
    '#include <unistd.h>',
    '#include <stdio.h>',
    'int main() { int fd[2]; pipe(fd); pid_t p = fork();',
    '  if (p == 0) { close(fd[0]); write(fd[1], "hello from child via pipe", 25); _exit(0); }',
    '  close(fd[1]); char buf[64]; read(fd[0], buf, 64);',
    '  printf("child pid=%d\\n", p); printf("parent received: %s\\n", buf); return 0; }',
    'EOF',
    '$ ls -l pipe_demo.c',
    '-rw-r--r-- 1 student student 612 Dec 24 10:12 pipe_demo.c',
    '$ ./pipe_demo',
    'bash: ./pipe_demo: No such file or directory'
  ].join('\n');

  // 结构化 JSON 规格：显式声明依赖、正则禁止项、退出码与步骤标记
  const SPEC_JSON = JSON.stringify({
    title: 'OS 实验三：Linux 进程与管道通信',
    steps: [
      { id: 1, title: '检查编译环境', requires: [], evidence: [
        { type: 'command', value: 'gcc --version' },
        { type: 'output', value: 'gcc' }
      ]},
      { id: 2, title: '编写源程序', requires: [1], evidence: [
        { type: 'command', value: "cat > pipe_demo.c << 'EOF'" },
        { type: 'artifact', value: 'pipe_demo.c' }
      ]},
      { id: 3, title: '编译程序', requires: [2], evidence: [
        { type: 'command', value: 'gcc -Wall -o pipe_demo pipe_demo.c' },
        { type: 'artifact', value: 'pipe_demo' },
        { type: 'forbidden', pattern: '\\b(error|warning)\\b' },
        { type: 'exit', value: '0' }
      ]},
      { id: 4, title: '运行程序', requires: [3], evidence: [
        { type: 'command', value: './pipe_demo' },
        { type: 'output', value: 'child pid=' },
        { type: 'output', value: 'parent received:' }
      ]},
      { id: 5, title: '观察系统调用', requires: [3], evidence: [
        { type: 'command', value: 'strace -f -e trace=clone,pipe,wait4 ./pipe_demo' },
        { type: 'output', value: 'clone(' },
        { type: 'output', value: 'pipe(' },
        { type: 'output', value: 'wait4(' }
      ]},
      { id: 6, title: '提交实验记录', requires: [2], evidence: [
        { type: 'command', value: 'git add pipe_demo.c' },
        { type: 'command', value: 'git commit -m "lab3"' },
        { type: 'output', value: '1 file changed' }
      ]}
    ]
  }, null, 2);

  // 带时间戳、ANSI 颜色、步骤标记与退出码的真实风格日志（含 error_rate=0.01 防误伤）
  const SUCCESS_MARKED_LOG = [
    '2026-12-25 10:00:01 ### STEP 1 START  # 检查编译环境',
    '2026-12-25 10:00:01 $ gcc --version',
    '2026-12-25 10:00:02 gcc (Ubuntu 11.4.0-1ubuntu1~22.04) 11.4.0',
    '2026-12-25 10:00:02 ### EXIT 0',
    '2026-12-25 10:00:02 ### STEP 1 END',
    '2026-12-25 10:00:03 ### STEP 2 START  # 编写源程序',
    "2026-12-25 10:00:03 $ cat > pipe_demo.c << 'EOF'",
    '2026-12-25 10:00:03 #include <unistd.h>',
    '2026-12-25 10:00:03 int main() { int fd[2]; pipe(fd); pid_t p = fork();',
    '2026-12-25 10:00:03   printf("child pid=%d\\n", p); printf("parent received: %s\\n", buf); return 0; }',
    '2026-12-25 10:00:03 EOF',
    '2026-12-25 10:00:04 -rw-r--r-- 1 student student 612 Dec 25 10:00 pipe_demo.c',
    '2026-12-25 10:00:04 ### EXIT 0',
    '2026-12-25 10:00:04 ### STEP 2 END',
    '2026-12-25 10:00:05 ### STEP 3 START  # 编译程序',
    '2026-12-25 10:00:05 $ gcc -Wall -o pipe_demo pipe_demo.c',
    '2026-12-25 10:00:06 \x1b[32mbuild ok, error_rate=0.01\x1b[0m',
    '2026-12-25 10:00:06 -rwxr-xr-x 1 student student 15992 Dec 25 10:00 pipe_demo',
    '2026-12-25 10:00:06 ### EXIT 0',
    '2026-12-25 10:00:06 ### STEP 3 END',
    '2026-12-25 10:00:07 ### STEP 4 START  # 运行程序',
    '2026-12-25 10:00:07 $ ./pipe_demo',
    '2026-12-25 10:00:07 child pid=24817',
    '2026-12-25 10:00:07 parent received: hello from child via pipe',
    '2026-12-25 10:00:07 ### EXIT 0',
    '2026-12-25 10:00:07 ### STEP 4 END',
    '2026-12-25 10:00:08 ### STEP 5 START  # 观察系统调用',
    '2026-12-25 10:00:08 $ strace -f -e trace=clone,pipe,wait4 ./pipe_demo',
    '2026-12-25 10:00:08 pipe([3, 4])                            = 0',
    '2026-12-25 10:00:08 clone(child_stack=NULL, flags=SIGCHLD)  = 24817',
    '2026-12-25 10:00:08 wait4(24817, [{WIFEXITED(s)}], 0, NULL) = 24817',
    '2026-12-25 10:00:08 ### EXIT 0',
    '2026-12-25 10:00:08 ### STEP 5 END',
    '2026-12-25 10:00:09 ### STEP 6 START  # 提交实验记录',
    '2026-12-25 10:00:09 $ git add pipe_demo.c',
    '2026-12-25 10:00:09 $ git commit -m "lab3"',
    '2026-12-25 10:00:09 [main 8f3a21c] lab3',
    '2026-12-25 10:00:09  1 file changed, 10 insertions(+)',
    '2026-12-25 10:00:09 ### EXIT 0',
    '2026-12-25 10:00:09 ### STEP 6 END'
  ].join('\n');

  return {
    spec: SPEC,
    specJSON: SPEC_JSON,
    success: { name: '成功样例 · 全 6 步完成', spec: SPEC, log: SUCCESS_LOG },
    failure: { name: '失败样例 · 漏掉第 3 步编译', spec: SPEC, log: FAILURE_LOG },
    structured: { name: '结构化样例 · 埋点日志', spec: SPEC_JSON, log: SUCCESS_MARKED_LOG }
  };
});
