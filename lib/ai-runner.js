const { spawn } = require('child_process');
const crypto = require('crypto');
const log = require('./logger');

const MAX_TIMEOUT = 5 * 60 * 1000; // 5 minutes

// In-memory store for running/completed jobs
const jobs = new Map();
// Map projectId -> jobId for active jobs
const activeProjectJobs = new Map();

/**
 * Substitute template variables in a prompt template string.
 */
function substituteVars(template, vars) {
  let result = template;
  for (const [key, value] of Object.entries(vars)) {
    result = result.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), value || '');
  }
  return result;
}

/**
 * Start a command as a background job with streaming output.
 * @param {string} bin - The binary to run (e.g. 'claude')
 * @param {string[]} args - Arguments array (e.g. ['--print', 'prompt text'])
 * @param {object} options - Options like { cwd }
 * Returns a jobId immediately. Poll getJob(jobId) for progress.
 */
function startJob(bin, args = [], options = {}) {
  const jobId = crypto.randomUUID();
  const projectId = options.projectId || null;
  const job = { output: '', result: '', done: false, error: null, exitCode: null, projectId, startedAt: Date.now() };
  jobs.set(jobId, job);

  if (projectId) {
    activeProjectJobs.set(projectId, jobId);
  }

  const child = spawn(bin, args, {
    cwd: options.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...options.env },
  });

  // Write stdin data if provided, then close
  if (options.stdin) {
    child.stdin.write(options.stdin);
  }
  child.stdin.end();

  job._child = child;

  child.stdout.on('data', (data) => {
    const chunk = data.toString();
    job.output += chunk;
    if (options.parseChunk) {
      options.parseChunk(chunk, job);
    } else {
      parseClaudeStreamJson(chunk, job);
    }
  });

  child.stderr.on('data', (data) => {
    const chunk = data.toString();
    job.output += chunk;
  });

  child.on('close', (code) => {
    job.exitCode = code;
    delete job._child;
    log.info(`Job ${jobId.slice(0,8)} closed with code ${code}, total output: ${job.output.length} chars`);
    if (code !== 0 && !job.error) {
      job.error = `Process exited with code ${code}`;
    }
    // Run onComplete before marking done, so consumers see the saved result
    if (options.onComplete) {
      try { options.onComplete(job); } catch (e) { log.error(`Job ${jobId.slice(0,8)} onComplete error: ${e.message}`, e); }
    }
    job.done = true;
    if (projectId) {
      activeProjectJobs.delete(projectId);
    }
    // Clean up job after 10 minutes
    setTimeout(() => jobs.delete(jobId), 10 * 60 * 1000);
  });

  child.on('error', (err) => {
    job.done = true;
    job.error = err.message;
    delete job._child;
    if (projectId) {
      activeProjectJobs.delete(projectId);
    }
    setTimeout(() => jobs.delete(jobId), 10 * 60 * 1000);
  });

  // Enforce timeout
  const timer = setTimeout(() => {
    if (!job.done) {
      child.kill('SIGTERM');
      job.done = true;
      job.error = 'Command timed out after 5 minutes';
    }
  }, MAX_TIMEOUT);

  child.on('close', () => clearTimeout(timer));

  return jobId;
}

/**
 * Get a job's current state.
 */
function getJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return null;
  const { _child, output, ...safe } = job;
  return { ...safe, output: job.result || job.output };
}

/**
 * Cancel a running job by killing its process.
 */
function cancelJob(jobId) {
  const job = jobs.get(jobId);
  if (!job || job.done) return false;
  if (job._child) {
    job._child.kill('SIGTERM');
  }
  job.done = true;
  job.error = 'Cancelled by user';
  job.exitCode = null;
  delete job._child;
  if (job.projectId) {
    activeProjectJobs.delete(job.projectId);
  }
  log.info(`Job ${jobId.slice(0,8)} cancelled by user`);
  return true;
}

/**
 * Get the active (running) job ID for a project, if any.
 */
function getActiveJobForProject(projectId) {
  const jobId = activeProjectJobs.get(projectId);
  if (!jobId) return null;
  const job = jobs.get(jobId);
  if (!job || job.done) {
    activeProjectJobs.delete(projectId);
    return null;
  }
  return jobId;
}

function getActiveJobs() {
  const active = [];
  for (const [jobId, job] of jobs) {
    if (!job.done) active.push(jobId);
  }
  return active;
}

function parseClaudeStreamJson(chunk, job) {
  for (const line of chunk.split('\n')) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line);
      if (msg.type === 'assistant' && msg.message?.content) {
        for (const block of msg.message.content) {
          if (block.type === 'text' && block.text) {
            job.result += block.text;
          }
        }
      } else if (msg.type === 'result' && msg.result) {
        job.result = msg.result;
      }
    } catch (_) { /* not JSON or partial line */ }
  }
}

function parsePlainText(chunk, job) {
  job.result += chunk;
}

module.exports = { substituteVars, startJob, getJob, cancelJob, getActiveJobForProject, getActiveJobs, parseClaudeStreamJson, parsePlainText };
