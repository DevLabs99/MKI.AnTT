// Filter inherited across exec. The API (outside this child) owns all sockets.
// Linux x86-64 staging only. Zero user programs are passed to a shell.
#include <linux/audit.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <linux/unistd.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <errno.h>
#include <stddef.h>
#include <unistd.h>
#include <stdio.h>
#define BLOCK(n) BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,__NR_##n,0,1), BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|EPERM)
static int limit(int which,rlim_t value) {
  struct rlimit r={value,value};
  return setrlimit(which,&r);
}
int main(int argc,char **argv) {
  if(argc<2) return 2;
  struct sock_filter ins[]={
    BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,arch)),
    BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,AUDIT_ARCH_X86_64,1,0),
    BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_KILL_PROCESS),
    BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,nr)),
    BPF_JUMP(BPF_JMP|BPF_JGE|BPF_K,0x40000000,0,1),
    BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_KILL_PROCESS),
    BLOCK(socket), BLOCK(connect), BLOCK(bind), BLOCK(listen), BLOCK(accept),
    BLOCK(accept4), BLOCK(sendto), BLOCK(sendmsg), BLOCK(sendmmsg),
    BLOCK(ptrace), BLOCK(process_vm_readv), BLOCK(process_vm_writev),
    BLOCK(io_uring_setup), BLOCK(mount), BLOCK(unshare), BLOCK(setns), BLOCK(bpf),
    BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ALLOW)
  };
  struct sock_fprog prog={sizeof(ins)/sizeof(*ins),ins};
  if(limit(RLIMIT_CORE,0)||limit(RLIMIT_CPU,40)||limit(RLIMIT_FSIZE,8*1024*1024)||limit(RLIMIT_NOFILE,256)||
    prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0)||prctl(PR_SET_SECCOMP,SECCOMP_MODE_FILTER,&prog)){
    perror("Unable to isolate worker");
    return 126;
  }
  execv(argv[1],argv+1);
  perror("Worker exec");
  return 127;
}
