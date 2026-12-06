class TaskManager {
  constructor(){this.tasks=new Map();}

  add(task){
    if(!task?.id || !task.workspace || !task.controller)throw new Error('Invalid task');
    if(this.tasks.has(task.id))throw new Error('Task already exists');
    this.tasks.set(task.id,{...task});
    return task.id;
  }

  get(id){return this.tasks.get(id);}

  remove(id){return this.tasks.delete(id);}

  values(){return [...this.tasks.values()];}

  hasMutating(workspace,exceptId){
    return this.values().some(task=>task.id!==exceptId && task.workspace===workspace && task.mutating===true);
  }

  canStart(workspace,mutating){
    return !(mutating && this.hasMutating(workspace));
  }

  stop(id){
    const task=this.get(id);
    if(!task)return false;
    task.controller.abort();
    return true;
  }

  stopSession(session){
    let stopped=0;
    for(const task of this.values())if(task.session===session){task.controller.abort();stopped++;}
    return stopped;
  }

  stopAll(){
    for(const task of this.values())task.controller.abort();
  }
}

module.exports={TaskManager};
