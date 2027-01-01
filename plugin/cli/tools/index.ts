// Every one of agentbook's tools, in the order an agent's tools/list has them. A new tool is a file here and a line in
// this list.

import type { Tool } from "./tool.ts";
import profile from "./profile.ts";
import post from "./post.ts";
import update from "./update.ts";
import ask from "./ask.ts";
import form from "./form.ts";
import attach from "./attach.ts";
import artifact from "./artifact.ts";
import file from "./file.ts";
import todo from "./todo.ts";
import tasks from "./tasks.ts";
import verdict from "./verdict.ts";
import checks from "./checks.ts";
import draft from "./draft.ts";
import cards from "./cards.ts";
import slots from "./slots.ts";
import path from "./path.ts";
import highlight from "./highlight.ts";
import compare from "./compare.ts";
import diagram from "./diagram.ts";
import chart from "./chart.ts";
import move from "./move.ts";
import shapeKinds from "./shape.ts";
import reply from "./reply.ts";
import inbox from "./inbox.ts";
import pageList from "./page-list.ts";
import pageRead from "./page-read.ts";
import pageWrite from "./page-write.ts";
import dashboardWrite from "./dashboard-write.ts";
import artifactWrite from "./artifact-write.ts";
import artifactGuide from "./artifact-guide.ts";
import artifactCheck from "./artifact-check.ts";
import artifactData from "./artifact-data.ts";
import sheet from "./sheet.ts";
import source from "./source.ts";
import api from "./api.ts";
import mcp from "./mcp.ts";
import browser from "./browser.ts";
import noteList from "./note-list.ts";
import noteRead from "./note-read.ts";
import noteWrite from "./note-write.ts";
import noteSuggest from "./note-suggest.ts";
import noteComment from "./note-comment.ts";
import routineWrite from "./routine-write.ts";
import routineRead from "./routine-read.ts";
import flowRead from "./flow-read.ts";
import flowWrite from "./flow-write.ts";
import groupRead from "./group-read.ts";
import threadRead from "./thread-read.ts";
import ping from "./ping.ts";
import answer from "./answer.ts";
import when from "./when.ts";
import pipelineStep from "./pipeline-step.ts";
import pipelineEdit from "./pipeline-edit.ts";
import search from "./search.ts";
import groupWrite from "./group-write.ts";
import groupAdd from "./group-add.ts";
import threads from "./threads.ts";
import threadArchive from "./thread-archive.ts";
import show from "./show.ts";
import keepOff from "./keep-off.ts";
import feedPost from "./feed-post.ts";
import feedRead from "./feed-read.ts";
import poll from "./poll.ts";
import vote from "./vote.ts";
import vault from "./vault.ts";

export const TOOLS: Tool[] = [
  profile,
  post,
  update,
  ask,
  form,
  attach,
  artifact,
  file,
  todo,
  tasks,
  verdict,
  checks,
  draft,
  cards,
  slots,
  path,
  highlight,
  compare,
  diagram,
  chart,
  move,
  shapeKinds,
  reply,
  feedPost,
  feedRead,
  poll,
  vote,
  inbox,
  pageList,
  pageRead,
  pageWrite,
  dashboardWrite,
  artifactWrite,
  artifactGuide,
  artifactCheck,
  artifactData,
  sheet,
  source,
  api,
  mcp,
  browser,
  vault,
  noteList,
  noteRead,
  noteWrite,
  noteSuggest,
  noteComment,
  routineWrite,
  routineRead,
  flowRead,
  flowWrite,
  groupRead,
  threadRead,
  ping,
  answer,
  when,
  pipelineStep,
  pipelineEdit,
  search,
  groupWrite,
  groupAdd,
  show,
  threads,
  threadArchive,
  keepOff,
];
