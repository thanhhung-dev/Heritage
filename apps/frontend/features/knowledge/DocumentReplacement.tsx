'use client';
import { useEffect,useRef,useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert,Button,Modal,Progress } from 'antd';
import { adminApi,jsonBody } from '@/features/admin/api';
import { useAdminAccess } from '@/features/admin/AdminShell';
import type { DocumentRecord } from '@/features/admin/types';
import { uploadFileType,UPLOAD_ACCEPT } from './file-policy';
import { uploadKnowledgeFile } from './upload-transport';
import type { KnowledgeUploadTicket } from './types';

export function DocumentReplacement({ document }: { document?:DocumentRecord }) {
  const {can}=useAdminAccess(),router=useRouter(),input=useRef<HTMLInputElement>(null),controller=useRef<AbortController|null>(null);
  const [open,setOpen]=useState(false),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[percent,setPercent]=useState(0),[error,setError]=useState('');
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function replace() {
    if(!document||!file||busy)return;
    let contentType:string;try{contentType=uploadFileType(file);}catch(failure){setError(failure instanceof Error?failure.message:'Invalid file.');return;}
    const current=new AbortController();controller.current=current;setBusy(true);setError('');
    try{
      const multipart=file.size>8*1024*1024,path='/uploads'+(multipart?'/multipart':'');
      const ticket=await adminApi<{upload_id:string;object_key:string;upload_url?:string;headers?:Record<string,string>;expires_at:string;part_size?:number;part_count?:number}>(path,
        {method:'POST',...jsonBody({parent_prefix:document.object_key.slice(0,document.object_key.lastIndexOf('/')+1),filename:file.name,content_type:contentType,size_bytes:file.size,document_id:document.id}),signal:current.signal});
      const transfer:KnowledgeUploadTicket={uploadId:ticket.upload_id,objectKey:ticket.object_key,uploadUrl:ticket.upload_url??'',requiredHeaders:ticket.headers??{},method:'PUT',expiresIn:600,sessionExpiresAt:ticket.expires_at,
        uploadTransport:multipart?'multipart':'direct',...(multipart?{multipart:{partSize:ticket.part_size!,partCount:ticket.part_count!}}:{})};
      await uploadKnowledgeFile(transfer,file,current.signal,event=>setPercent(Math.min(95,Math.round(event.loaded/file.size*95))));
      const result=await adminApi<DocumentRecord>(path+'/'+ticket.upload_id+'/complete',{method:'POST',signal:current.signal});
      setOpen(false);router.replace('/admin/documents/details?'+new URLSearchParams({key:result.object_key}));
    }catch(failure){if(!current.signal.aborted)setError(failure instanceof Error?failure.message:'Unable to replace document.');}
    finally{setBusy(false);controller.current=null;}
  }
  if(!document||!can('knowledge.upload','storage.upload'))return null;
  return <><Button disabled={document.status==='processing'} onClick={()=>{setOpen(true);setFile(null);setError('');setPercent(0);}}>Replace file</Button>
    <Modal title="Replace document file" open={open} onCancel={()=>{controller.current?.abort();setOpen(false);}} onOk={()=>void replace()} confirmLoading={busy} okButtonProps={{disabled:!file}}>
      <Alert type="info" message="The new file creates a document revision. Submit it for review and index it before retiring the previous source." />
      <Button disabled={busy} onClick={()=>input.current?.click()}>{file?.name??'Choose replacement file'}</Button><input ref={input} type="file" hidden accept={UPLOAD_ACCEPT} onChange={event=>{setFile(event.target.files?.[0]??null);event.target.value='';}} />
      {percent>0&&<Progress percent={percent} />}{error&&<Alert type="error" message={error} role="alert" />}
    </Modal>
  </>;
}
