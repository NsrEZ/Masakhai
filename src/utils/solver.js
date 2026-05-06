import { Euler, Matrix4, Quaternion, Vector3, Matrix3, MathUtils } from 'three'

import { 
    HEAD_SMOOTHING, BODY_SMOOTHING, HAND_SMOOTHING,
    lSHOULDER, rSHOULDER, lELBOW, rELBOW, lWRIST, rWRIST, lPINKY, rPINKY, lINDEX, rINDEX,
    lHIP, rHIP, lKNEE, rKNEE, lANKLE, rANKLE, lHEEL, rHEEL,
    WRIST, THUMB, INDEX, MIDDLE, RING, PINKY, FINGERS, LM_VIS_THRESH
} from '@/utils/constants'

const poseLms = new Array(33)
for (let lmIdx = 0; lmIdx < poseLms.length; lmIdx++) {
    poseLms[lmIdx] = new Vector3()
}

const handLms = new Array(21)
for (let lmIdx = 0; lmIdx < handLms.length; lmIdx++) {
    handLms[lmIdx] = new Vector3()
}

const headRotMat = new Matrix4()
const headEuler = new Euler()
const headQuat = new Quaternion()

const invIdentityMat = new Matrix4().invert()
const shoulderRotMat = new Matrix4()
const spineEuler = new Euler()
const spineQuat = new Quaternion()
const zRotQuat = new Quaternion(0, 0, 1, 0)

const axes = new Matrix3()
const xAxis = new Vector3(), yAxis = new Vector3(), zAxis = new Vector3()
const rotWorld = new Quaternion(), rotLocal = new Quaternion()
const userLimbWorld = new Vector3(), userLimbLocal = new Vector3()
const avatarLimbLocal = new Vector3(0, 1, 0)

const lSmoothedTwist = new Quaternion()
const rSmoothedTwist = new Quaternion()

const PALM_INDEX_BASE = 5
const PALM_PINKY_BASE = 17

export function animateFace(meshes, blendshapes) {
    for (const blendshape of blendshapes) {
        if (blendshape['score'] < LM_VIS_THRESH) continue
        
        let blendshapeName = blendshape['categoryName']
        if (blendshapeName.endsWith('Left')) {
            blendshapeName = blendshapeName.slice(0, -4) + 'Right'
        } else if (blendshapeName.endsWith('Right')) {
            blendshapeName = blendshapeName.slice(0, -5) + 'Left'
        }

        for (const mesh of meshes) {
            if(!mesh) continue;
            const blenshapeIdx = mesh.morphTargetDictionary[blendshapeName]
            
            if (blenshapeIdx !== undefined) {
                mesh.morphTargetInfluences[blenshapeIdx] = blendshape['score']
            }
        }
    }
}

export function rotateHead(bones, faceMatrix) {
    headRotMat.fromArray(faceMatrix)
    headEuler.setFromRotationMatrix(headRotMat)

    headEuler.set(headEuler.x / 2, -headEuler.y, -headEuler.z)
    headQuat.setFromEuler(headEuler)
    // 🔥 SAFEGUARD: Check if bones exist before rotating
    if (bones[0]) bones[0].quaternion.slerp(headQuat, HEAD_SMOOTHING)
    
    headEuler.set(headEuler.x / 10, -headEuler.y / 5, -headEuler.z / 5)
    headQuat.setFromEuler(headEuler)
    if (bones[1]) bones[1].quaternion.slerp(headQuat, HEAD_SMOOTHING)
    
    headEuler.set(headEuler.x / 20, -headEuler.y / 10, -headEuler.z / 10)
    headQuat.setFromEuler(headEuler)
    if (bones[2]) bones[2].quaternion.slerp(headQuat, HEAD_SMOOTHING)  
}

export function animateBody(bodyBones, legBones, landmarks, legsVisible, trackLegs, defaultLegQuats) {
    landmarks.forEach((landmark, lmIdx) => {
        poseLms[lmIdx].set(-landmark.x, -landmark.y, -landmark.z)
    })

    const shoulderX = poseLms[rSHOULDER].clone().sub(poseLms[lSHOULDER]).normalize()
    const shoulderY = poseLms[lSHOULDER].clone().lerp(poseLms[rSHOULDER], 0.5).normalize()
    const shoulderZ = shoulderX.clone().cross(shoulderY).normalize()
    shoulderRotMat.set(
        shoulderX.x, shoulderY.x, shoulderZ.x, 0,
        shoulderX.y, shoulderY.y, shoulderZ.y, 0,
        shoulderX.z, shoulderY.z, shoulderZ.z, 0,
        0, 0, 0, 1
    ).multiply(invIdentityMat)

    spineEuler.setFromRotationMatrix(shoulderRotMat)
    spineEuler.set(spineEuler.x / 16, spineEuler.y / 2, spineEuler.z / 2)
    spineQuat.setFromEuler(spineEuler)
    
    // 🔥 SAFEGUARD
    if (bodyBones[0]) bodyBones[0].quaternion.slerp(spineQuat, BODY_SMOOTHING)
    if (bodyBones[1]) bodyBones[1].quaternion.slerp(spineQuat, BODY_SMOOTHING)

    createShoulderAxes(poseLms[rSHOULDER], poseLms[lSHOULDER])
    solveRotation(bodyBones[2], poseLms[lSHOULDER], poseLms[lELBOW], BODY_SMOOTHING, false, 1.4)
    updateAxes()
    solveRotation(bodyBones[3], poseLms[lELBOW], poseLms[lWRIST], BODY_SMOOTHING, false, 1.4)
    poseLms[lINDEX].lerp(poseLms[lPINKY], 0.5)
    updateAxes()
    solveRotation(bodyBones[4], poseLms[lWRIST], poseLms[lINDEX], BODY_SMOOTHING, false, 1.4)

    createShoulderAxes(poseLms[lSHOULDER], poseLms[rSHOULDER])
    solveRotation(bodyBones[5], poseLms[rSHOULDER], poseLms[rELBOW], BODY_SMOOTHING, false, 1.4)
    updateAxes()
    solveRotation(bodyBones[6], poseLms[rELBOW], poseLms[rWRIST], BODY_SMOOTHING, false, 1.4)
    poseLms[rINDEX].lerp(poseLms[rPINKY], 0.5)
    updateAxes()
    solveRotation(bodyBones[7], poseLms[rWRIST], poseLms[rINDEX], BODY_SMOOTHING, false, 1.4)

    if (legsVisible && trackLegs) {
        createHipAxes(poseLms[lHIP], poseLms[rHIP])
        solveRotation(legBones[0], poseLms[lHIP], poseLms[lKNEE], BODY_SMOOTHING, true)
        updateAxes()
        solveRotation(legBones[1], poseLms[lKNEE], poseLms[lANKLE], BODY_SMOOTHING)
        updateAxes()
        solveRotation(legBones[2], poseLms[lANKLE], poseLms[lHEEL], BODY_SMOOTHING)

        createHipAxes(poseLms[lHIP], poseLms[rHIP])
        solveRotation(legBones[3], poseLms[rHIP], poseLms[rKNEE], BODY_SMOOTHING, true)
        updateAxes()
        solveRotation(legBones[4], poseLms[rKNEE], poseLms[rANKLE], BODY_SMOOTHING)
        updateAxes()
        solveRotation(legBones[5], poseLms[rANKLE], poseLms[rHEEL], BODY_SMOOTHING)
    } else {
        resetRotations(legBones, defaultLegQuats)
    }
}

export function animateHand(wristBone, forearmBone, landmarks, handedness) {
    landmarks.forEach((landmark, lmIdx) => {
        handLms[lmIdx].set(-landmark.x, -landmark.y, -landmark.z)
    })
    applyForearmTwist(wristBone, forearmBone, handedness)
    solveHand(wristBone, handedness)
}

export function resetBlendshapes(meshes) {
    for (const mesh of meshes) {
        for (const key in mesh.morphTargetInfluences) {
            mesh.morphTargetInfluences[key] = 0
        }
    }
}

export function resetRotations(bones, quats) {
    bones.forEach((bone, boneIdx) => {
        // 🔥 SAFEGUARD
        if (bone && quats[boneIdx]) {
            bone.quaternion.copy(quats[boneIdx])
        }
    })
}

function createShoulderAxes(landmarkFrom, landmarkTo) {
    yAxis.copy(landmarkTo.clone().sub(landmarkFrom).normalize())
    zAxis.copy(landmarkTo.clone().lerp(landmarkFrom, 0.5).negate().normalize())
    xAxis.copy(yAxis.clone().cross(zAxis).normalize())
    axes.set(
        xAxis.x, yAxis.x, zAxis.x,
        xAxis.y, yAxis.y, zAxis.y,
        xAxis.z, yAxis.z, zAxis.z
    )
}

function createHipAxes(lHipLm, rHipLm) {
    xAxis.copy(lHipLm.clone().sub(rHipLm).normalize())
    yAxis.set(0, -1, 0)
    zAxis.copy(xAxis.clone().cross(yAxis).normalize())
    axes.set(
        xAxis.x, yAxis.x, zAxis.x,
        xAxis.y, yAxis.y, zAxis.y,
        xAxis.z, yAxis.z, zAxis.z
    )
}

function updateAxes() {
    rotWorld.setFromUnitVectors(yAxis, userLimbWorld)
    xAxis.applyQuaternion(rotWorld)
    yAxis.applyQuaternion(rotWorld)
    zAxis.applyQuaternion(rotWorld)
    axes.set(
        xAxis.x, yAxis.x, zAxis.x,
        xAxis.y, yAxis.y, zAxis.y,
        xAxis.z, yAxis.z, zAxis.z
    )
}

function solveRotation(avatarBone, parentLm, childLm, smoothing, isHip=false, zAmplifier=1.0) {
    // 🔥 SAFEGUARD: Skip if bone is missing!
    if (!avatarBone) return; 

    const dir = childLm.clone().sub(parentLm)
    dir.z *= zAmplifier
    userLimbWorld.copy(dir).normalize()
    userLimbLocal.copy(userLimbWorld).applyMatrix3(axes.invert()).normalize()
    rotLocal.setFromUnitVectors(avatarLimbLocal, userLimbLocal)

    if (isHip) {
        rotLocal.multiplyQuaternions(zRotQuat, rotLocal)
    }

    avatarBone.quaternion.slerp(rotLocal, smoothing)
}

function applyForearmTwist(avatarWristBone, avatarForearmBone, handedness) {
    // 🔥 SAFEGUARD: Skip if bones are missing!
    if (!avatarWristBone || !avatarForearmBone) return;

    const palmIndexBase = handLms[PALM_INDEX_BASE]
    const palmPinkyBase = handLms[PALM_PINKY_BASE]
    const palmMiddleBase = handLms[MIDDLE] 

    avatarWristBone.updateMatrixWorld(true)

    const currentQuat = new Quaternion()
    avatarWristBone.getWorldQuaternion(currentQuat)

    const boneY = new Vector3(0, 1, 0).applyQuaternion(currentQuat).normalize()
    const boneZ = new Vector3(0, 0, 1).applyQuaternion(currentQuat).normalize()

    const targetY = palmMiddleBase.clone().sub(handLms[WRIST]).normalize()
    const targetX = new Vector3()
    if (handedness === 'Right') {
        targetX.copy(palmIndexBase.clone().sub(palmPinkyBase)).normalize()
    } else {
        targetX.copy(palmPinkyBase.clone().sub(palmIndexBase)).normalize()
    }
    const targetZ = targetX.clone().cross(targetY).normalize()

    const projBoneZ   = boneZ.clone().projectOnPlane(boneY).normalize()
    const projTargetZ = targetZ.clone().projectOnPlane(boneY).normalize()

    if (projBoneZ.lengthSq() < 0.01 || projTargetZ.lengthSq() < 0.01) return

    const perpX = boneY.clone().cross(projBoneZ).normalize()
    const rawTwistAngle = Math.atan2(projTargetZ.dot(perpX), projTargetZ.dot(projBoneZ))

    const targetTwistQuat = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rawTwistAngle)

    const smoothedTwist = handedness === 'Right' ? rSmoothedTwist : lSmoothedTwist
    smoothedTwist.slerp(targetTwistQuat, 0.15) 

    const identity = new Quaternion()
    const forearmTwist = identity.clone().slerp(smoothedTwist, 0.6)
    const wristTwist   = new Quaternion().slerp(smoothedTwist, 0.4)

    avatarForearmBone.quaternion.multiply(forearmTwist)
    avatarWristBone.quaternion.multiply(wristTwist)
}

function solveHand(avatarWristBone, handedness) {
    // 🔥 SAFEGUARD: Skip if bone is missing or has no children!
    if (!avatarWristBone || !avatarWristBone.children) return;

    const FINGER_NAMES = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']
    
    for (let fingerIdx = 0; fingerIdx < 5; fingerIdx++) {
        const fingerName = FINGER_NAMES[fingerIdx]
        let avatarBone = avatarWristBone.children.find(child => child.name.includes(fingerName))
        
        if (!avatarBone) continue 

        const realFingerId = fingerIdx 

        if (handedness == 'Right') {
            xAxis.copy(handLms[INDEX].clone().sub(handLms[PINKY]).normalize())
        } else {
            xAxis.copy(handLms[PINKY].clone().sub(handLms[INDEX]).normalize())
        }
        
        yAxis.copy(handLms[MIDDLE].clone().sub(handLms[WRIST]).normalize())
        zAxis.copy(xAxis.clone().cross(yAxis).normalize())
        axes.set(
            xAxis.x, yAxis.x, zAxis.x,
            xAxis.y, yAxis.y, zAxis.y,
            xAxis.z, yAxis.z, zAxis.z
        )

        for (let landmarkIdx = FINGERS[realFingerId]; ; landmarkIdx++) {
            solveRotation(avatarBone, handLms[landmarkIdx], handLms[landmarkIdx + 1], HAND_SMOOTHING)
            
            if (realFingerId > 0) {
                avatarBone.rotation.y = 0
                avatarBone.rotation.x = clampRadiansToDegrees(avatarBone.rotation.x, -10, 100)
                if (landmarkIdx == FINGERS[realFingerId]) {
                    avatarBone.rotation.z = clampRadiansToDegrees(avatarBone.rotation.z, -20, 20)
                } else {
                    avatarBone.rotation.z = 0
                }
            } 
            
            if (landmarkIdx == FINGERS[realFingerId] + 2) {
                break
            }
            avatarBone = avatarBone.children[0]
            updateAxes()
        }
    }
}

function clampRadiansToDegrees(value, min, max) {
    min = MathUtils.degToRad(min)
    max = MathUtils.degToRad(max)
    return Math.min(Math.max(value, min), max)
}