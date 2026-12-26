import {mountPasswordlessEntry,mountAdminAccount} from './passwordless-entry.js';
const form=document.querySelector('[data-sign-in]');
if(form)mountPasswordlessEntry(form,{origin:location.origin,home:'/admin/forms/content/',action:'fronteras_admin'});
const account=document.querySelector('[data-account]');
const csrfToken=document.querySelector('meta[name=csrf]')?.content;
if(account&&csrfToken){
  account.hidden=false;
  mountAdminAccount(account,{csrfToken,login:'/admin/',directory:'/v1/admin/users'});
}
