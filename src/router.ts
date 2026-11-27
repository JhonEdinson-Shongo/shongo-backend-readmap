import { createRouter, createWebHistory } from 'vue-router'
import { aplicarSeo } from './lib/seo'

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', name: 'inicio', component: () => import('./views/Inicio.vue') },
    { path: '/roadmap', name: 'roadmap', component: () => import('./views/Roadmap.vue') },
    { path: '/area/:id', name: 'area', component: () => import('./views/Area.vue'), props: true },
    { path: '/nivel/:id', name: 'nivel', component: () => import('./views/Nivel.vue'), props: true },
    { path: '/leccion/:id', name: 'leccion', component: () => import('./views/Leccion.vue'), props: true },
    { path: '/escenarios', name: 'escenarios', component: () => import('./views/Escenarios.vue') },
    { path: '/terminos', name: 'terminos', component: () => import('./views/Terminos.vue') },
    { path: '/glosario', redirect: '/terminos' },
    { path: '/progreso', name: 'progreso', component: () => import('./views/Progreso.vue') },
    { path: '/:pathMatch(.*)*', name: 'no-encontrado', component: () => import('./views/NoEncontrado.vue') },
  ],
  scrollBehavior(to, from, guardada) {
    if (guardada) return guardada
    if (to.hash) return { el: to.hash, top: 90 }
    if (to.path === from.path) return false
    return { top: 0 }
  },
})

router.afterEach((to) => aplicarSeo(to))
