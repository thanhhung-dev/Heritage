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
import type { KnowledgeFile, KnowledgeObject } from './types';
import { knowledgeApi } from '@/services/knowledge.service';

export function DocumentReplacement({ document, file: original, onSaved }: { document?:DocumentRecord; file?:KnowledgeFile; onSaved?:()=>void }) {
  const {can}=useAdminAccess(),router=useRouter(),input=useRef<HTMLInputElement>(null),controller=useRef<AbortController|null>(null);
  const [open,setOpen]=useState(false),[file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[percent,setPercent]=useState(0),[error,setError]=useState('');
  const [snapshot,setSnapshot]=useState<KnowledgeObject|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function replace() {
    if((!document&&!original)||!file||busy)return;
    let contentType:string;try{contentType=uploadFileType(file);}catch(failure){setError(failure instanceof Error?failure.message:'Invalid file.');return;}
    const current=new AbortController();controller.current=current;setBusy(true);setError('');
    try{
      if (!document) {
        if (!snapshot || snapshot.key !== original?.key) throw new Error('Close and reopen this dialog to read the current file.');
        const targetType = uploadFileType({ name: snapshot.name, size: file.size });
        if (targetType !== contentType) throw new Error('Choose a replacement with the same file format. The R2 filename is kept.');
        const ticket = await knowledgeApi.beginUpload({ folder: snapshot.key.slice(0, snapshot.key.lastIndexOf('/') + 1),
          filename: snapshot.name, contentType, size: file.size, expectedEtag: snapshot.etag }, current.signal);
        await uploadKnowledgeFile(ticket, file, current.signal, event => setPercent(Math.min(95, Math.round(event.loaded / file.size * 95))));
        await knowledgeApi.complete(ticket.uploadId, current.signal);
        setOpen(false); onSaved?.(); return;
      }
      const multipart=file.size>8*1024*1024,path='/uploads'+(multipart?'/multipart':'');
      const ticket=await adminApi<{upload_id:string;object_key:string;upload_url?:string;headers?:Record<string,string>;expires_at:string;part_size?:number;part_count?:number}>(path,
        {method:'POST',...jsonBody({parent_prefix:document.object_key.slice(0,document.object_key.lastIndexOf('/')+1),filename:file.name,content_type:contentType,size_bytes:file.size,document_id:document.id}),signal:current.signal});
      const transfer:KnowledgeUploadTicket={uploadId:ticket.upload_id,objectKey:ticket.object_key,uploadUrl:ticket.upload_url??'',requiredHeaders:ticket.headers??{},method:'PUT',expiresIn:600,sessionExpiresAt:ticket.expires_at,
        uploadTransport:multipart?'multipart':'direct',...(multipart?{multipart:{partSize:ticket.part_size!,partCount:ticket.part_count!}}:{})};
      await uploadKnowledgeFile(transfer,file,current.signal,event=>setPercent(Math.min(95,Math.round(event.loaded/file.size*95))));
      const result=await adminApi<DocumentRecord>(path+'/'+ticket.upload_id+'/complete',{method:'POST',signal:current.signal});
      setOpen(false);onSaved?.();router.replace('/admin/documents/details?'+new URLSearchParams({key:result.object_key}));
    }catch(failure){if(!current.signal.aborted)setError(failure instanceof Error?failure.message:'Unable to replace document.');}
    finally{setBusy(false);controller.current=null;}
  }
  if((!document&&!original)||!can('knowledge.upload','storage.upload'))return null;
  return <><Button disabled={document?.status==='processing'} onClick={()=>{
      setOpen(true);setFile(null);setError('');setPercent(0);setSnapshot(null);
      if (!document && original) {
        controller.current?.abort(); const current = new AbortController(); controller.current = current;
        void knowledgeApi.object(original.key, current.signal).then(value => { if (!current.signal.aborted) setSnapshot(value); })
          .catch(failure => { if (!current.signal.aborted) setError(failure instanceof Error ? failure.message : 'Unable to read the file.'); });
      }
    }}>Replace file</Button>
    <Modal title="Replace document file" open={open} onCancel={()=>{if(!busy){controller.current?.abort();setOpen(false);}}} onOk={()=>void replace()} confirmLoading={busy} closable={!busy} maskClosable={!busy} cancelButtonProps={{disabled:busy}} okButtonProps={{disabled:!file||(!document&&!snapshot)}}>
      <Alert type="info" message={document ? 'The new file creates a document revision. Submit it for review and index it before retiring the previous source.' : 'Replace this R2 file with the same format. Its filename is kept. Changes do not publish or index the source.'} />
      <Button disabled={busy} onClick={()=>input.current?.click()}>{file?.name??'Choose replacement file'}</Button><input ref={input} type="file" hidden accept={UPLOAD_ACCEPT} onChange={event=>{setFile(event.target.files?.[0]??null);event.target.value='';}} />
      {percent>0&&<Progress percent={percent} />}{error&&<Alert type="error" message={error} role="alert" />}
    </Modal>
  </>;
}
