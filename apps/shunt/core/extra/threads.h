/* A small thread pool for hosts that have no job system of their own. Not part of the core, which starts no threads: compile threads.cpp along with it.
 *
 *   sh_threads* pool = sh_threads_create(3);
 *   sh_world_desc desc = {0};
 *   sh_threads_jobs(pool, &desc.jobs);
 *   sh_world* world = sh_world_create(&desc);
 *
 * Destroy the world first, then the pool. A pool serves one world at a time. */
#ifndef SHUNT_THREADS_H
#define SHUNT_THREADS_H
#include "shunt/shunt.h"

#ifdef __cplusplus
extern "C" {
#endif
typedef struct sh_threads sh_threads;
SH_API sh_threads* sh_threads_create(int helpers); /* helpers work alongside the thread that steps the world; NULL if there are none */
SH_API void sh_threads_destroy(sh_threads* pool);
SH_API void sh_threads_jobs(sh_threads* pool, sh_job_system* out);
#ifdef __cplusplus
}
#endif
#endif
